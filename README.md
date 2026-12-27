# RelayOPS

RelayOPS helps dispatchers track stock, courier capacity and deliveries across neighborhood hubs.

[Live site](https://relayops-f5d94.web.app/) · [Portfolio](https://elvismoyo.com/) · [Desktop](docs/RelayOPS-Overview.jpg) · [Mobile](docs/RelayOPS-Mobile.jpg)

## Why I built it

Working in pharmacy operations taught me to ask how much of the stock on the shelf was already promised. I built RelayOPS so a dispatcher can check what’s left and who can deliver it before taking another order.

## How it works

Queuing a dispatch deducts stock once. Choose a courier to reserve a slot immediately, or let RelayOPS assign one at pickup. Confirming delivery frees the slot. The map illustrates delivery zones without tracking couriers.

```mermaid
flowchart TD
    UI[React dashboard] -->|Local demo| Local[In-memory data]
    UI -->|Connect live| API[Express API]
    Other[Second window] -->|Check revision| API
    API -->|Demo hub or operator scope| Hub[Hub access check]
    Hub -->|Prisma transaction| DB[(PostgreSQL)]
```

## Key features & technical choices

- **Concurrent orders.** I lock the hub row before checking stock and courier capacity. [These tests](server/tests/integration.test.ts) cover two orders competing for stock and rollback after a failed write.
- **Stale forms and retries.** A revision check catches edits from another window. I save a receipt so retrying the same order won’t deduct stock twice.
- **Stock history.** The audit log records why someone removed stock and the count before and after.

## Tech stack

- **Frontend** · React, TypeScript, Vite, Tailwind CSS, Lucide
- **Backend** · Node.js, Express, Zod
- **Database** · PostgreSQL, Prisma
- **Hosting and checks** · Firebase Hosting and Functions, GitHub Actions, Node test runner, Oxlint

## API endpoints & data model snapshot

<details>
<summary>Routes, permissions and stored fields</summary>

Firebase exposes [two fictional hubs](server/tests/showcase.test.ts). The standalone API also supports operator tokens scoped to assigned hubs. Hub requests use `x-tenant-id`.

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Check schema and access mode |
| `POST /api/connect` | Demo only | Create missing samples and list hubs |
| `GET /api/tenants` | Demo or operator | List permitted hubs |
| `GET /api/overview` | Demo or operator | Read one hub and its last 100 audit events |
| `GET /api/changes?since=<revision>` | Demo or operator | Check the hub revision |
| `POST /api/dispatches` | Demo or operator | Queue a shipment |
| `PATCH /api/dispatches/:id/status` | Demo or operator | Accept pickup or confirm delivery |
| `PATCH /api/inventory/:id/adjust` | Demo or operator | Add or remove units |
| `PATCH /api/inventory/:id/restock` | Demo or operator | Add stock |
| `POST /api/reset` | Demo only | Restore one hub after confirmation |

Edits and resets require `If-Match` and `Idempotency-Key`. [Two dispatchers, one unit of stock](docs/ENGINEERING.md) · [Prisma schema](server/prisma/schema.prisma)

- `Tenant` holds `id`, `regionCode`, `sandbox` and `revision`. Each child record carries `tenantId`.
- `DispatchBatch` links `skuId`, `quantity`, optional `courierId` and `status` to a unique `manifestCode`.
- `InventorySku` tracks `unitsOnHand` and `reorderThreshold`. `Courier` tracks `activeLoadCount` and `maxCapacity`.
- `AuditEvent` stores `previousState` and `nextState`. `MutationReceipt` stores the result by hub, actor and key.

</details>

## Running it locally

Use npm and Node.js 22.18+ on the 22.x line, or Node.js 24+.

```bash
git clone "https://github.com/Elvismoyo/RelayOPS.git" RelayOPS
cd RelayOPS
npm ci
npm run dev
```

Open the URL Vite prints. The optional [client example](.env.example) lists `VITE_APP_MODE` and `VITE_API_BASE_URL`.

**Shared mode** needs Docker Compose v2 or a disposable local PostgreSQL 16 database. Open a second terminal at the repository root.

```bash
npm ci --prefix server
npm run setup:db
docker compose --env-file server/.env up -d --wait
npm --prefix server run migrate
npm --prefix server run dev
```

`setup:db` creates an ignored `server/.env` with a random local password. It preserves any existing file. If you use your own local database, skip setup and Compose. Copy [server/.env.example](server/.env.example) to `server/.env` and set `DATABASE_URL`. The other settings are `POSTGRES_PASSWORD` for Docker, `PORT`, `RELAYOPS_ACCESS` and `CORS_ORIGINS`.

Vite proxies `/api` to port 4000. Select **Connect live** to create the sample hubs on first use.

Run server tests on a disposable local database with permission to create schemas.

```bash
npm run check
npm --prefix server run build
(cd server && node --env-file=.env --import tsx --test tests/*.test.ts)
npm ci --prefix worker
npm --prefix worker test
```

[CI](.github/workflows/ci.yml) lints, tests and builds the app. It also migrates PostgreSQL, runs the seed twice to catch duplicate inserts, and checks the [worker and SQL routines](docs/ENGINEERING.md#worker-schema-checks).

[Deployment notes](docs/PUBLISHING.md) cover Firebase and the optional Pages workflow.

After `git add`, run `npm run check:commit` in Bash. This scans staged files with Gitleaks. Install Gitleaks first outside Linux x64.

## Known tradeoffs & what’s next

Visible tabs check for changes about every 3.5 seconds. I use one revision per hub, so a restock can interrupt an unrelated dispatch draft. I’d measure those conflicts before splitting revisions by record.

## Demo / access notes

Start with **New dispatch** in the local demo. Reloading clears local edits. For a shared view, select **Connect live** and **Open second window**. Queue an order in one window and watch the stock count in the other.

**Use fictional details only.** Anyone can edit the shared demo without signing in. **Reset shared hub** affects everyone at that hub. **Disconnect** returns to your local edits in the same tab.
