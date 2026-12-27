-- Apply on the isolated branch after creating the relayops_web login
-- with read-only access to the showcase schema and no other schemas.
GRANT USAGE ON SCHEMA showcase TO relayops_web;
GRANT SELECT ON ALL TABLES IN SCHEMA showcase TO relayops_web;
GRANT UPDATE (revision) ON showcase."Tenant" TO relayops_web;
GRANT UPDATE ("unitsOnHand","updatedAt") ON showcase."InventorySku" TO relayops_web;
GRANT UPDATE ("activeLoadCount",status) ON showcase."Courier" TO relayops_web;
GRANT INSERT, UPDATE (status,"courierId","updatedAt") ON showcase."DispatchBatch" TO relayops_web;
GRANT INSERT ON showcase."AuditEvent",showcase."MutationReceipt" TO relayops_web;
