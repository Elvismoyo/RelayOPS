-- Requires a newly prepared, disposable showcase schema. Always rolls back.
BEGIN;
DO $test$
DECLARE
 hub text := 'tenant-bk-north';
 spec jsonb := '{"skuId":"sku-101","recipientOrg":"Sample depot","destinationZone":"Test","quantity":3,"priority":"EXPRESS"}';
 batch jsonb;
 replay jsonb;
 job text;
 actual integer;
BEGIN
 batch := showcase.apply_change(hub,'test','test-new-dispatch',0,'create',NULL,spec);
 replay := showcase.apply_change(hub,'test','test-new-dispatch',0,'create',NULL,spec);
 IF batch <> replay OR batch->>'status'<>'QUEUED' THEN RAISE EXCEPTION 'Receipt mismatch'; END IF;
 job := batch->>'id';
 IF showcase.apply_change(hub,'test','test-accept',1,'advance',job,'{}')->>'status'<>'IN_TRANSIT' THEN RAISE EXCEPTION 'Pickup failed'; END IF;
 IF showcase.apply_change(hub,'test','test-deliver',2,'advance',job,'{}')->>'status'<>'DELIVERED' THEN RAISE EXCEPTION 'Delivery failed'; END IF;
 PERFORM showcase.apply_change(hub,'test','test-remove',3,'adjust','sku-101','{"delta":-1,"reason":"Damaged"}');
 PERFORM showcase.apply_change(hub,'test','test-return',4,'restock','sku-101','{"amount":4}');
 SELECT "unitsOnHand" INTO actual FROM showcase."InventorySku" WHERE id='sku-101';
 IF actual<>140 OR (showcase.overview(hub)->>'revision')::integer<>5 THEN RAISE EXCEPTION 'Incorrect final state'; END IF;
END
$test$;
ROLLBACK;
