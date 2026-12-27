# Publishing RelayOPS

For local development, follow [Running it locally](../README.md#running-it-locally). The deployment script targets the existing Firebase project `relayops-f5d94`. I keep deployment separate from [CI](../.github/workflows/ci.yml).

## Firebase Hosting and Functions

Use npm with Node.js 22.x from 22.18.0 onward, or Node.js 24 or newer. To publish, use a signed-in Firebase CLI with access to the project. Check the active account with `firebase login:list`. Work from a clean project root containing `firebase.json`. Keep dotenv files, database dumps and service account exports outside the deployment directory. The script stops if it detects a conflicting local `DATABASE_URL` in the server environment files it checks.

| Command | Effect |
| --- | --- |
| `npm run deploy -- --check` | Install locked client and server dependencies, run client tests and lint, then build both locally. |
| `npm run deploy` | Install dependencies, run client tests, publish the API and frontend, then verify both sample hubs. |
| `npm run verify:live` | Check the published Firebase workspace. |
| `npm run verify:live -- http://127.0.0.1:4000/api` | Check a running local showcase API. |

The [deployment script](../scripts/deploy.mjs) builds the shared client with a same-origin `/api` base. [Firebase predeploy hooks](../firebase.json) compile the Node.js 22 function and build Vite assets before upload. Hosting rewrites `/api/**` to `api` in `us-central1` ahead of the single-page app fallback. The Firebase function always uses the public showcase policy.

### Database setup

The function takes its PostgreSQL connection from the server-side `DATABASE_URL` secret. For an already migrated database and configured secret, proceed directly to deployment. The script leaves migrations to the maintainer.

For a new database or pending migrations, check the target and its migration history against the [supplied migrations](../server/prisma/migrations). Back up existing data first. Resolve any divergent migration history before continuing. In Bash, enter the direct migration connection for the intended database and schema at the hidden prompt.

```bash
npm ci --prefix server --include=dev
(
  read -rsp "Direct PostgreSQL URL " DATABASE_URL
  echo
  export DATABASE_URL
  npm --prefix server run migrate
)
```

If the runtime secret needs setting or rotating, enter a connection reachable from Firebase at the CLI prompt. Keep secrets out of the client bundle, command history and repository.

```bash
firebase functions:secrets:set DATABASE_URL --project relayops-f5d94
```

Run `npm run deploy` when the target is ready. The first connection creates any missing sample hubs and their records in a transaction. Reconnecting preserves existing edits.

### Verification

Open [RelayOPS](https://relayops-f5d94.web.app/) and select **Connect live**. The [verification script](../scripts/verify.mjs) checks the access mode, both expected hubs, their inventory and couriers, and revision polling. Its connection can initialize missing samples. It leaves existing dispatches and stock alone.

If verification fails after deployment, the release may already be live. Inspect the issue and rerun `npm run verify:live`.

| Symptom | What to check |
| --- | --- |
| HTML instead of API data | Inspect the Hosting rewrite and verify that Hosting and the function came from the same build. |
| Wrong access mode | Check `/api/health` for protocol 2, showcase mode and shared reset support. |
| Database unavailable | Review `firebase functions:log --only api --project relayops-f5d94`, the runtime secret and database permissions. Keep logs private. |
| Schema error | Check both Prisma migrations on the target database. |
| Hub identifier conflict | Inspect the reserved IDs and region codes before retrying. Preserve existing tenant ownership. |

Anyone can edit or reset a public sample hub. Use fictional information only. The receipt limit bounds stored changes between resets. Monitor traffic and cost separately.

## Browser modes and GitHub Pages

| `VITE_APP_MODE` | Behavior |
| --- | --- |
| `demo` | Runs entirely in the browser. The manual [Pages workflow](../.github/workflows/pages.yml) publishes this build from `main`. |
| `shared` | Starts locally and offers **Connect live**. This is the default and the Firebase build. |
| `api` | Connects automatically. Disconnecting leaves the page in local mode on reload. |

`VITE_API_BASE_URL` defaults to `/api`. In shared mode, `?live=1` requests a connection on page load. The server determines which hubs the caller can access.

## Optional server configurations

**Standalone Express.** The local server listens on loopback. A separate protected client can use `RELAYOPS_ACCESS` in protected mode with operator records in the server-side `RELAYOPS_OPERATORS` secret. Each record contains an operator ID, token hash and permitted tenant IDs. Configure `CORS_ORIGINS` for a separate browser origin if needed. The supplied dashboard expects showcase mode.

**Edge worker.** This alternative uses an authenticated gateway and an isolated Neon PostgreSQL schema. The gateway must remove caller-supplied identity headers and inject the authenticated identity. The worker shares the Zod validators and omits shared reset.

1. Install the root, server and worker dependencies. Follow the [worker schema checks](ENGINEERING.md#worker-schema-checks) on a fresh isolated branch with a migration role.
2. Create the restricted `relayops_web` login for that schema and apply [worker/grants.sql](../worker/grants.sql). It grants reads and selected writes. Keep its connection in the server-side `RELAYOPS_SHOWCASE_URL` secret.
3. Run `npm run build && npm --prefix worker run build`. The worker embeds the Vite assets into `dist/server/index.js`. Build it last because Vite clears the output directory.
