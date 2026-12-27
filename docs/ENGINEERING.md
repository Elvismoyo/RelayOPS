# RelayOPS engineering notes

## When two dispatchers reserve the last unit

I use a row lock on the selected hub so two dispatchers cannot both reserve the same stock. [The Express write transaction](../server/src/commit.ts) rechecks hub access, looks for a matching receipt, then checks the revision before reading stock or courier capacity.

```mermaid
sequenceDiagram
    participant A as Dispatcher A
    participant B as Dispatcher B
    participant S as Express
    participant D as PostgreSQL
    A->>S: Queue at revision 12
    S->>D: Lock hub and check receipt
    B->>S: Queue at revision 12
    S->>D: Wait for the same hub lock
    D-->>S: Commit stock, dispatch, audit and revision 13
    S-->>A: Created
    D-->>S: Current revision is 13
    S-->>B: Conflict, refresh the hub
```

The two requests above use different request IDs. An exact retry with the original ID returns the saved result while its receipt exists. Transactions at other hubs can proceed independently. A failed stock, courier or audit write rolls back the whole operation.

## Request details

The [route table](../README.md#api-endpoints--data-model-snapshot) covers the Express API. Send JSON for POST and PATCH requests. Connect with an empty JSON object. The hub routes require `x-tenant-id`, which selects a hub within the caller’s permitted scope.

| Operation | Input |
| --- | --- |
| Queue dispatch | `recipientOrg`, `destinationZone`, `skuId` and integer `quantity` from 1 to 10,000. Optional `courierId` and `priority`. |
| Advance dispatch | Move one step from queued to in transit or from in transit to delivered. Delivered and exception records cannot advance. |
| Adjust stock | A nonzero integer `delta` of up to 5,000 units in either direction. Include `reason` for removals. |
| Restock | An integer `amount` from 1 to 5,000. The default is 50. |
| Reset shared hub | Send `{"confirm":"RESET_SHARED_HUB"}` after explicit confirmation. |

For these five operations, send the quoted revision in `If-Match` and a unique `Idempotency-Key`. The [client](../src/api/relayopsApi.ts) generates a UUID per submission. Missing preconditions return HTTP 428. A stale revision or a reused key with different input returns HTTP 409. After a timeout, refresh and check the audit trail before submitting a new command.

## Refresh behavior

The React client validates the hub list and first overview before switching stores. Disconnecting stops the live subscription and restores the tab’s original local store. Local edits stay in memory.

Visible tabs wait roughly 3.5 seconds between unchanged revision checks. Hidden tabs stop polling. A changed revision, resumed tab or conflict prompts a fresh overview. Failed checks pause edits and delay retries. Express reads each overview in a repeatable-read transaction. Showcase requests return the current revision immediately. Protected mode can hold a poll for up to 12 seconds.

## Shared data boundaries

- The Firebase function allows only the two [reserved ID and region pairs](../server/src/samples.ts) with the sandbox flag set. The first connection populates only newly inserted hubs. An ID or region conflict with another tenant rolls back initialization.
- Reset replaces the selected hub’s sample records and clears its old receipts while retaining the hub and increasing its revision. At 1,000 stored receipts the shared Express API requires a reset before further edits.
- All writers should use the API. A direct database update can bypass the revision change that alerts connected tabs.

## Worker schema checks

The optional worker uses [PostgreSQL routines](../worker/routines.sql). [CI](../.github/workflows/ci.yml) runs the following checks after installing all three packages, building the client and server, migrating the local database, seeding twice and running the server tests.

Use a fresh disposable PostgreSQL database with no existing `showcase` schema. The commands below assume `psql` is configured to connect to that database as a migration role. Confirm its target first. The preparation step creates and populates the schema once. The SQL check rolls back its own test changes.

```bash
node_modules/.bin/tsc -p worker/tsconfig.json
npm --prefix worker test
node worker/prepare.mjs | psql -v ON_ERROR_STOP=1
psql -v ON_ERROR_STOP=1 -f worker/check.sql
npm --prefix worker run build
```

CI then rebuilds the standalone browser demo. See [publishing notes](PUBLISHING.md) for separate build targets.
