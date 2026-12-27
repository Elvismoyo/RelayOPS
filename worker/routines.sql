-- A single query gives the UI a consistent snapshot and avoids a row explosion
-- from joining every courier, stock item and dispatch to every audit record.
CREATE FUNCTION showcase.overview(hub text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,showcase AS $$
  SELECT jsonb_build_object(
    'revision', t.revision,
    'inventory', coalesce((SELECT jsonb_agg(to_jsonb(i) - 'updatedAt' ORDER BY i."skuCode")
      FROM "InventorySku" i WHERE i."tenantId"=t.id),'[]'),
    'couriers', coalesce((SELECT jsonb_agg(to_jsonb(c) - 'createdAt' ORDER BY c."fullName")
      FROM "Courier" c WHERE c."tenantId"=t.id),'[]'),
    'dispatches', coalesce((SELECT jsonb_agg(
        (to_jsonb(d)-'createdAt')||jsonb_build_object('skuName',i.name,
        'courierName',coalesce(c."fullName",'Unassigned'),'updatedAt',d."updatedAt" AT TIME ZONE 'UTC')
        ORDER BY d."updatedAt" DESC, d.id)
      FROM "DispatchBatch" d JOIN "InventorySku" i ON i.id=d."skuId" AND i."tenantId"=t.id
      LEFT JOIN "Courier" c ON c.id=d."courierId" AND c."tenantId"=t.id WHERE d."tenantId"=t.id),'[]'),
    'auditEvents', coalesce((SELECT jsonb_agg(to_jsonb(a)||jsonb_build_object(
        'createdAt',a."createdAt" AT TIME ZONE 'UTC') ORDER BY a."createdAt" DESC, a.id)
      FROM (SELECT * FROM "AuditEvent" WHERE "tenantId"=t.id ORDER BY "createdAt" DESC,id LIMIT 100) a),'[]')
  ) FROM "Tenant" t WHERE t.id=hub AND t.sandbox
$$
-- next routine
-- Single-statement transaction for edge runtimes that cannot keep a TCP
-- connection open. Match the version and receipt semantics of server/src/commit.ts.
CREATE FUNCTION showcase.apply_change(hub text, who text, nonce text, expected integer, operation text, item text, payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,showcase AS $$
DECLARE
  ver integer;
  prior "MutationReceipt";
  signature text := jsonb_build_array(expected,operation,item,payload)::text;
  sku "InventorySku";
  job "DispatchBatch";
  rider "Courier";
  amount integer;
  response jsonb;
  original text;
  reason text;
  event_time timestamp := clock_timestamp() AT TIME ZONE 'UTC';
BEGIN
  SELECT revision INTO ver FROM "Tenant" WHERE id=hub AND sandbox FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Hub unavailable.'; END IF;
  SELECT * INTO prior FROM "MutationReceipt" WHERE "tenantId"=hub AND actor=who AND key=nonce;
  IF FOUND THEN
    IF prior.fingerprint<>signature THEN RAISE EXCEPTION 'Request ID already used.'; END IF;
    RETURN prior.result;
  END IF;
  IF ver IS DISTINCT FROM expected THEN RAISE EXCEPTION 'Hub changed. Review the latest data before saving.'; END IF;

  IF operation IN ('adjust','restock','create') THEN
    SELECT * INTO sku FROM "InventorySku" WHERE "tenantId"=hub AND id=CASE WHEN operation='create' THEN payload->>'skuId' ELSE item END;
    IF NOT FOUND THEN RAISE EXCEPTION 'SKU unavailable at this hub.'; END IF;
    amount := CASE operation WHEN 'create' THEN -(payload->>'quantity')::integer
      WHEN 'restock' THEN (payload->>'amount')::integer ELSE (payload->>'delta')::integer END;
    IF amount IS NULL OR amount=0 OR amount < -10000 OR amount>5000 OR (operation='create' AND amount>=0)
      OR (operation='restock' AND amount<=0) OR (operation='adjust' AND (amount < -5000 OR (amount<0 AND coalesce(trim(payload->>'reason'),'')='')))
      THEN RAISE EXCEPTION 'Invalid stock request.'; END IF;
    IF sku."unitsOnHand"::bigint + amount NOT BETWEEN 0 AND 2147483647 THEN RAISE EXCEPTION 'Check stock and quantity.'; END IF;
    UPDATE "InventorySku" SET "unitsOnHand"="unitsOnHand"+amount, "updatedAt"=event_time
      WHERE id=sku.id AND "tenantId"=hub RETURNING to_jsonb("InventorySku") INTO response;
    IF operation='create' THEN
      IF payload->>'courierId' IS NOT NULL THEN
        UPDATE "Courier" SET "activeLoadCount"="activeLoadCount"+1 WHERE id=payload->>'courierId'
          AND "tenantId"=hub AND status<>'OFF_SHIFT' AND "activeLoadCount"<"maxCapacity" RETURNING * INTO rider;
        IF NOT FOUND THEN RAISE EXCEPTION 'Courier unavailable or full.'; END IF;
      END IF;
      INSERT INTO "DispatchBatch"(id,"tenantId","manifestCode","recipientOrg","destinationZone","skuId",quantity,"courierId",priority,"updatedAt")
        VALUES(gen_random_uuid(),hub,'MAN-'||upper(left(replace(gen_random_uuid()::text,'-',''),12)),payload->>'recipientOrg',
          payload->>'destinationZone',sku.id,-amount,rider.id,(payload->>'priority')::"Priority",event_time)
        RETURNING * INTO job;
      reason := 'Allocated to '||job."manifestCode";
    ELSE
      reason := coalesce(payload->>'reason','Shelf replenishment');
    END IF;
    INSERT INTO "AuditEvent"(id,"tenantId","entityType","entityId",action,"previousState","nextState","createdAt")
      VALUES(gen_random_uuid(),hub,'InventorySku',sku.id,
      CASE WHEN operation='create' THEN 'STOCK_ALLOCATED' WHEN amount<0 THEN 'STOCK_REMOVED' ELSE 'STOCK_RESTOCKED' END,
      jsonb_build_object('unitsOnHand',sku."unitsOnHand"),jsonb_build_object('unitsOnHand',sku."unitsOnHand"+amount,'delta',amount,'reason',reason),event_time);
  ELSIF operation='advance' THEN
    SELECT * INTO job FROM "DispatchBatch" WHERE id=item AND "tenantId"=hub;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch unavailable.'; END IF;
    original := job.status;
    IF job.status='QUEUED' THEN
      IF job."courierId" IS NULL THEN
        SELECT * INTO rider FROM "Courier" WHERE "tenantId"=hub AND status<>'OFF_SHIFT' AND "activeLoadCount"<"maxCapacity"
          ORDER BY (status='AVAILABLE') DESC, "activeLoadCount", id LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'No courier has capacity.'; END IF;
        UPDATE "Courier" SET "activeLoadCount"="activeLoadCount"+1 WHERE id=rider.id AND "tenantId"=hub;
        job."courierId" := rider.id;
      END IF;
      UPDATE "Courier" SET status='ON_ROUTE' WHERE id=job."courierId" AND "tenantId"=hub AND status<>'OFF_SHIFT' RETURNING * INTO rider;
      IF NOT FOUND THEN RAISE EXCEPTION 'Courier unavailable.'; END IF;
      job.status := 'IN_TRANSIT';
    ELSIF job.status='IN_TRANSIT' THEN
      UPDATE "Courier" SET "activeLoadCount"="activeLoadCount"-1, status=CASE WHEN EXISTS(
        SELECT 1 FROM "DispatchBatch" WHERE "tenantId"=hub AND "courierId"=job."courierId" AND id<>item AND status='IN_TRANSIT'
        ) THEN 'ON_ROUTE'::"CourierStatus" ELSE 'AVAILABLE'::"CourierStatus" END
        WHERE id=job."courierId" AND "tenantId"=hub AND "activeLoadCount">0 RETURNING * INTO rider;
      IF NOT FOUND THEN RAISE EXCEPTION 'Check the courier assignment.'; END IF;
      job.status := 'DELIVERED';
    ELSE RAISE EXCEPTION 'This manifest cannot advance.';
    END IF;
    UPDATE "DispatchBatch" SET status=job.status,"courierId"=job."courierId","updatedAt"=event_time
      WHERE id=item AND "tenantId"=hub RETURNING * INTO job;
    SELECT * INTO sku FROM "InventorySku" WHERE id=job."skuId" AND "tenantId"=hub;
  ELSE RAISE EXCEPTION 'Unsupported operation.';
  END IF;
  IF operation IN ('create','advance') THEN
    INSERT INTO "AuditEvent"(id,"tenantId","entityType","entityId",action,"previousState","nextState","createdAt")
      VALUES(gen_random_uuid(),hub,'DispatchBatch',job.id,CASE job.status WHEN 'QUEUED' THEN 'DISPATCH_QUEUED'
        WHEN 'IN_TRANSIT' THEN 'PICKUP_ACCEPTED' ELSE 'DELIVERY_CONFIRMED' END,
        CASE WHEN original IS NOT NULL THEN jsonb_build_object('status',original) ELSE NULL END,
        jsonb_build_object('status',job.status,'manifestCode',job."manifestCode",'quantity',job.quantity,'courierId',rider.id),event_time);
    response:=(to_jsonb(job)-'createdAt')||jsonb_build_object('skuName',sku.name,'courierName',coalesce(rider."fullName",'Unassigned'),'updatedAt',event_time AT TIME ZONE 'UTC');
  END IF;
  UPDATE "Tenant" SET revision=revision+1 WHERE id=hub;
  INSERT INTO "MutationReceipt"("tenantId",actor,key,fingerprint,result) VALUES(hub,who,nonce,signature,response);
  RETURN response;
END
$$
