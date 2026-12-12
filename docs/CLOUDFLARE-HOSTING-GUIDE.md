# Cloudflare hosting guide

Reviewed2026-11-03. This is a deployment guide, not a deployment record. No Cloudflare account, paid resource, database, DNS record or existing Site was changed. The Wrangler example below has not been dry-run or deployed here.

## Choose the right distribution

The public website, synthetic analyst demo and read-only fixture API already have a Cloudflare-compatible Worker build. They need no database. The existing `chatgpt.site` deployment is managed through Sites; it is distinct from a Worker in your own Cloudflare account. Its `.openai/hosting.json` project ID is not a Cloudflare account ID and must not be repurposed.

The private account/collector/security-data backend currently runs on Node.js and PostgreSQL. Adding a database binding to the public Worker does not enable that backend: `server/public-worker.ts` deliberately imports only the fixture API. The private Finance implementation is separately retained and must not be pushed to this public repository or deployed as part of the demo.

## Publish the public demo in your Cloudflare account

### 1. Use the clean public source

Install Node24 (matching CI), Git and a Cloudflare account. A custom domain is optional; a `workers.dev` address is enough to start.

The latest public-safe changes are on `codex/public-collector-preview`, head `3a6ed43eacdbfd44b81120bf798aed6c4575d7b3`, in [draft PR17](https://github.com/NathanMabasa/veycord-sentinel/pull/17). They are not merged to `main`. For testing that synthetic demo, use a new clean clone, not the local branch containing private Finance history:

```sh
git clone --branch codex/public-collector-preview --single-branch https://github.com/NathanMabasa/veycord-sentinel.git veycord-cloudflare-demo
cd veycord-cloudflare-demo
```

Inspect package scripts before installation, then:

```sh
npm ci
npm run build:public
npm run test:public
```

Use approved `main` after review for a long-lived automatic production deployment. This demo guide does not approve draft authentication/real-data release gates. The regular `npm run build` is for the Node distribution and is not the public build command. Public build replaces generated `dist`; the new clone avoids disturbing your running private app.

### 2. Add an explicit Wrangler configuration

Create `wrangler.public.jsonc` in that clone's root with:

```json
{
  "name": "veycord-sentinel-demo",
  "main": "dist/server/index.js",
  "compatibility_date": "2026-11-03",
  "workers_dev": true,
  "no_bundle": true,
  "find_additional_modules": false
}
```

This points Wrangler at our already-bundled ESM Worker. UI assets are embedded by `build:public`; do not add an assets directory pointing at `dist/server`, publish the regular Node server, or add D1/R2/database secrets for this demo. `no_bundle` requires a fully bundled plain JavaScript Worker, which is what this build produces. See [Wrangler configuration](https://developers.cloudflare.com/workers/wrangler/configuration/).

No Wrangler dependency/configuration is currently committed in PR17. The commands below use the official Wrangler4 CLI via `npx`; for repeatable CI, select and review an exact Wrangler release and commit its lockfile later.

### 3. Authenticate, inspect the upload, then deploy

```sh
npx wrangler@4 login
npx wrangler@4 deploy --config wrangler.public.jsonc --dry-run
npx wrangler@4 deploy --config wrangler.public.jsonc
```

Complete the Cloudflare OAuth login in your own browser. Do not paste account API tokens or database URLs into chat, Git or frontend `VITE_` variables. The last command publishes the synthetic demo. Wrangler prints the actual URL, normally `https://veycord-sentinel-demo.<your-subdomain>.workers.dev`. Inspect its upload size against your plan; the application's8MiB build guard is not proof it meets Cloudflare's plan-specific compressed bundle/CPU limits. Official [CLI deployment guide](https://developers.cloudflare.com/workers/get-started/guide/), [platform limits](https://developers.cloudflare.com/workers/platform/limits/).

### 4. Verify the deployed version

Visit `/`, `/demo`, `/docs/api`, `/product#finance`, `/workspace` and `/api/v1/health`. Confirm:

- Demo search/filtering and the synthetic Finance preview work; Finance is accurately marked in development.
- Health reports synthetic mode, not a real database connection.
- `/workspace` explains self-hosting and does not request a service credential.
- `/api/private/v1`, `/api/workspace/v1`, `/api/auth` and `/api/collector/v1` do not expose usable real-data/account routes. Unknown endpoints can return404; do not mistake that for a provisioned private service.
- Browser console/network errors, responsive behavior, HTTPS and security headers are checked on the actual cloud URL.

Cloud deployment verification is distinct from the local tests already passed on PR17. This guide has not performed those cloud checks.

### 5. Connect GitHub after the configuration is reviewed

Commit the explicit configuration to a public-safe review branch. In Cloudflare, open **Workers & Pages → Create application → GitHub**, authorize only the selected repository and choose `NathanMabasa/veycord-sentinel`. For an existing Worker, use its **Settings → Builds → Connect**.

Use Worker name `veycord-sentinel-demo` to match the configuration. Set the repository root as the build root, Node24, build command `npm run build:public && npm run test:public`, and deploy command `npx wrangler@4 deploy --config wrangler.public.jsonc`. Configure the reviewed production branch explicitly; do not automatically publish arbitrary contributor branches or the local private Finance branch. A pinned Wrangler release is preferable before ongoing automation.

Git pushes can then trigger Cloudflare builds. This does not update the separate Sites deployment. Cloudflare may offer framework autoconfiguration when configuration is absent; review its proposed changes rather than accepting a generic static-Vite setup that discards our fixture API/security wrapper. Official [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Can Cloudflare supply the database?

| Option | What it provides | Fit for this application |
| --- | --- | --- |
| D1 | Managed database with SQLite semantics | Possible for a redesigned bounded application, but not compatible with our PostgreSQL schema/driver/RLS/advisory locks as-is |
| Hyperdrive | Connection pooling/acceleration to an existing Postgres or MySQL database | A candidate if we port the private API to Workers; it does not provision the PostgreSQL database |
| R2 | Object storage | Candidate for encrypted event archives/backups; not a replacement for indexed event search or account storage |
| Managed PostgreSQL outside Cloudflare | Actual Postgres database, e.g. Neon | Closest to the implemented store; provider role privileges, identity schema, TLS, region and recovery still need verification |

D1's current Free allowance includes5GB total account storage,5million rows read/day and100,000 rows written/day, with a500MB maximum for each Free database. Those are row operations, not numbers of events/users; scans and indexes affect usage. It is not a free unlimited SIEM store. Sources: [D1 overview](https://developers.cloudflare.com/d1/), [pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/).

Hyperdrive connects to databases hosted elsewhere. Moving this API to Workers also requires changes to the Node entrypoint, identity/session/database pool lifecycle and deployment controls, plus regression evidence for transaction-local authorization and locks. Review/disable query caching for authorization/revocation-sensitive queries; cached access decisions cannot stand in for current membership or credential state. Sources: [Hyperdrive](https://developers.cloudflare.com/hyperdrive/), [query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/).

Neon currently offers a free Postgres plan (published allowance1GB/project and100CU-hours/month/project). It is an option for a synthetic pilot, not a validated connection or guaranteed production capacity for Sentinel. Keep the working Better Auth implementation; choosing a database provider does not require replacing identity. Source: [Neon pricing](https://neon.com/pricing).

## Recommended real-data architecture and remaining work

Start with the public demo on Workers. For the initial real-data pilot, retain the existing Node/PostgreSQL design on a suitable app host behind HTTPS/Cloudflare, rather than rewriting the data plane to D1. For example, keep the marketing/demo host separate from an `app` host where Node serves both the private UI and API on one origin. Workers-only private hosting is a later port to validate, not a configuration toggle.

Besides a database, these remain necessary:

1. **Backend hosting and release evidence:** Node process supervision, TLS/proxy/origin configuration, runtime-only secrets, separate offline migration/provisioning credentials, verified deployment/rollback and final-head review. PR16 authentication remains draft.
2. **Account/workspace lifecycle:** the private Node API now supports email-bound invitation signup, MFA, college workspaces, role-checked workspace invitations, server-derived membership, request-scoped RLS and credential-scoped collector ingestion. This has local integration evidence only. The public Cloudflare Worker still serves synthetic data and does not host this account/data API; a same-origin HTTPS route to the private Node service, deployment verification, limits, privacy/operations review and independent assessment remain required before real college use.
3. **Collection reliability:** selected collector, bounded durable sender spool/retry, replay/outage accounting and real source-health UI. Current ingest-only credentials and JSON receiver are the tested foundation.
4. **Operations and resource control:** scheduled retention and detection/notification jobs, protected offsite backups/restore drills, observability/alerts, global abuse/concurrency bounds and measured storage/CPU/ingestion costs. Manual local backup/retention is not an operated hosted service.
5. **Data stewardship and security acceptance:** retention/deletion/export across stores/backups, region/residency choice, privacy/incident terms and independent scoped assessment. A South African edge location does not by itself establish South African storage residency; verify the chosen products' actual location controls. [D1 location guidance](https://developers.cloudflare.com/d1/configuration/data-location/).
6. **Private Finance product:** separate private build/source boundary, real server-enforced entitlement, durable transaction/investigation storage and evaluated financial detections. Its synthetic marketing preview is not that service.

Cloudflare Workers Free currently allows100,000 requests/day and10ms CPU per invocation; paid Workers has a minimum$5/month subscription plus applicable usage. Our embedded-asset adapter invokes the Worker for asset requests too, so do not apply unlimited free static-asset claims to this exact implementation. Evaluate Workers Static Assets separately if volume grows. Database, app-host, domain, archive and other services can add cost. Source: [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/).

The next low-risk step is your own Cloudflare **synthetic demo** deployment. A real-user service needs the backend/release work above in addition to a database.
