ALTER TABLE "Tenant" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0, ADD COLUMN "sandbox" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "MutationReceipt" (
  "tenantId" TEXT NOT NULL REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actor" TEXT NOT NULL, "key" TEXT NOT NULL, "fingerprint" TEXT NOT NULL,
  "result" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("tenantId", "actor", "key")
);
CREATE INDEX "MutationReceipt_createdAt_idx" ON "MutationReceipt" ("createdAt");
-- Existing invalid rows need review. Do not silently rewrite real stock or assignments.
ALTER TABLE "InventorySku" ADD CONSTRAINT "nonnegative_stock" CHECK ("unitsOnHand" >= 0) NOT VALID;
ALTER TABLE "Courier" ADD CONSTRAINT "bounded_load" CHECK ("activeLoadCount" BETWEEN 0 AND "maxCapacity") NOT VALID;
ALTER TABLE "DispatchBatch" ADD CONSTRAINT "positive_quantity" CHECK ("quantity" > 0) NOT VALID;
