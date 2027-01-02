# Private collector ingestion — first implementation slice

Status2026-12-09: opt-in, tenant-scoped receiver with bounded canonical JSON ingestion. Workspace administrators can issue and revoke source credentials in the authenticated application after fresh MFA; offline operator issuance remains available for recovery and setup. This is not a managed collector fleet or a general Syslog/GELF/OTLP listener. Use synthetic data until deployment/security gates are reviewed. No Graylog source or additional dependency was imported.

## What the pieces do

- `db/collector-operator.ts`: offline database-administrator issuance/revocation. Issue creates256 random secret bits, stores a SHA-256 digest and writes the credential once to a new private0600 file; it never prints the token. A maximum32 lifetime credential rows per workspace bounds storage until reviewed cleanup exists. Expired/revoked rows count toward that limit.
- Authenticated workspace source management: only an active workspace administrator can issue/revoke keys, and the identity service requires MFA confirmation within five minutes. In-app rotation issues a replacement key for the same source, leaves the old key active during rollout, and requires an explicit fresh-MFA revocation after delivery is verified. The interface displays each key only once; the database keeps a digest. Migration009 adds narrowly scoped security-definer functions instead of direct runtime write privileges. A maximum32 lifetime rows and audit-capacity checks apply here too.
- `server/collector-api.ts`: ingest-only `POST /api/collector/v1/events`; no reads, cases or account fallback. Collector bearer tokens use a distinct `vsc_` prefix. A global hash lookup resolves a valid credential to one workspace, then the store applies that tenant's RLS and quotas. The event payload, operator key and login cookies cannot choose/authorize this scope.
- `collector_credentials`: immutable source/workspace binding, expiry/revocation and database-backed request allowance. Runtime may read and update only counter columns; it cannot issue, extend, rebind or revoke a credential. Forced RLS is defense in depth; as elsewhere, possession of the application DB role is a broader trust boundary than an API credential.
- Existing PostgreSQL ingestion: rechecks credential validity under a row lock before storing the batch, validates every event's source, evaluates existing authored rules and atomically stores events/findings/audit. Ingestion audit identifies the collector's credential ID, never its secret/hash.
- `scripts/collector-sample.ts`: a synthetic connectivity check using Node's HTTP client. It is not a log tailer/agent. It reads the private credential file, refuses redirects and remote plaintext HTTP, then prints a searchable event ID and safe counts.

## Set up a synthetic instance

First follow [private workspace setup](PRIVATE-WORKSPACE.md), with separate administrator and restricted runtime configuration. No private files or databases were changed automatically by this feature. Apply migrations with the offline admin configuration:

```sh
npm run db:migrate
```

Migrations006 and008 add credential storage and globally unique token hashes for tenant resolution; migration009 adds admin-only in-app key management. The receiver and key issue path stay off unless `SENTINEL_COLLECTOR_ENABLED=true`; private mode must also be enabled. There is no public Worker receiver. Start the regular Node build with runtime-only configuration and terminate external traffic at a correctly configured HTTPS proxy. Do not put admin URLs or credential/output file paths in the server process.

Issue a synthetic source credential using the offline admin environment (`.env` is loaded by the operator command):

```sh
umask 077
mkdir -p .data/collector
printf '%s\n' '{"source":"webapp-production","ttlHours":24,"workspaceId":"COLLEGE_WORKSPACE_UUID"}' > .data/collector/issue.json
SENTINEL_COLLECTOR_FILE=.data/collector/issue.json \
SENTINEL_COLLECTOR_OUTPUT=.data/collector/credential.json \
npm run collector:operator -- issue
```

The input must be an owned0600 regular file, at most4KiB, without links. Source is a stable lowercase slug, maximum80 characters. Lifetime is1–2160 hours, default24. For a college workspace, include its `workspaceId` from the invite output; without it the CLI uses `SENTINEL_WORKSPACE_ID`. The command uses the offline database administrator configuration. Output must not already exist and should be inside a private directory. Do not paste its token into screenshots, shell commands, the browser, Git or logs. If issue fails after writing an output, its database transaction is rolled back: that file is not an active credential. Inspect/remove it privately before retrying with a new output path.

With a regular build and configured `.env.runtime`, enabling the receiver for this process is explicit:

```sh
npm run build
SENTINEL_COLLECTOR_ENABLED=true npm start
```

In another shell, send the synthetic sample to the configured Node port (default8787):

```sh
SENTINEL_COLLECTOR_CREDENTIAL=.data/collector/credential.json \
SENTINEL_COLLECTOR_URL=http://127.0.0.1:8787/api/collector/v1/events \
npm run collector:sample
```

The sample includes a source-reported failure count for the existing experimental VC-002 rule. This is not newly implemented multi-event brute-force correlation or proof of an attack. Use a separately authorized account/operator session to search the printed event ID and inspect its finding; the collector credential cannot do that search.

## Contract and failure behavior

Authorization: `Authorization: Bearer <collector-token>` in the header only. Send uncompressed UTF-8 `application/json` with the existing `{ "events": [...] }` shape documented in [PRIVATE-API.md](PRIVATE-API.md). Every event must use the enrolled source slug. Workspace identity comes from the stored credential binding, not the payload or the API host's default workspace. Origin/cookie-bearing requests, query parameters and unknown event/envelope fields are rejected.

Limits:256KiB actual body bytes,1–100 events per batch,10 authenticated requests per database-clock minute per credential (including malformed bodies), at most four receiver steps that may use a database connection at once per gateway instance (the credential lookup, the request allowance and the final write; below the shared database pool, so the workspace API keeps a connection), at most 128 request bodies being read at once per gateway instance (so read buffers stay under 32MiB; events already read can wait up to two more seconds to be stored), of which three per workspace and two per credential, one database step at a time per workspace, and a 3-second body-read deadline. Reading a body never holds a database slot, so slow senders cannot block other tenants until they fill all 128 body-read slots, which needs 43 workspaces with valid credentials (reachable over days when open sign-up is on). A request that finds a cap full waits in a bounded line, for two seconds in all, except at the 128 body-read cap, which refuses at once. A credential has at most four requests under way, and a workspace nine across the credentials this process has already seen. After that the collector gets 503 with `Retry-After: 1` and retries. The body-read slot is reserved before the allowance is charged, so a full receiver does not use up the allowance; a request can still get 503 at the allowance check or the final write when the database slots are full, and the final-write case has already been charged. Known-rejected and blocked-network tokens are refused from memory before any slot is taken. Credentials that do not resolve are remembered for 60 seconds and skip the database; when accounts are enabled with a trusted client address header (`SENTINEL_TRUSTED_IP_HEADER`), a client network that presents 20 unknown credentials in a minute (60 across an IPv6 /48) gets 429 for unknown credentials for the rest of that minute without a database lookup. Credentials that authenticated in the last ten minutes are still admitted, so a collector sharing that address keeps working; a newly issued credential on the same address may wait up to a minute. This memory is per gateway process and resets on restart. A counter saturates at11; retries/new sessions/gateway instances cannot reset it. Counter time never moves backward if requests overlap a minute boundary. These bounds do not establish distributed service-wide connection/abuse protection or workload capacity. The existing workspace storage and audit quotas still apply.

202 is returned only after events/findings/audit commit, with `{data:{accepted,duplicates,findings}}`. When a workspace is over half full, failed sign-ins beyond what a finding needs, and sign-ins that repeat one by the same account from the same place within the hour (the first 20 are kept when the app does not say where), are acknowledged but not kept, and `skipped` counts them; over three quarters full, those an existing finding already covers are not kept either. An attack that has no finding yet is always kept, so a full workspace does not switch the detection off. When the space runs out, the oldest failed sign-ins that arrived more than an hour ago and did not lead to a finding or a case are removed to make room, from the sending app itself or, while that holds less than an equal share, from an app that holds more; if nothing may go, the delivery is refused with 409. Administrators are warned at 80% and when something was refused. Anyone can cause failed sign-ins, so they must not use up the room for other events. It is not a promise of an independent disk journal, HA or external notification delivery. Deduplication uses `(workspace, source, eventId)`: first stored payload wins; a repeated ID is counted as a duplicate even if its contents changed. Collectors must retain stable IDs for retries and assign new IDs to different events. Durability still depends on the configured PostgreSQL/storage settings.

401: invalid/unknown/expired/revoked credential.400: invalid canonical data.403: the key was made for another source name; keep the events and correct the setting.405: unsupported method.409: workspace capacity reached, or this key's app already fills 80% of it while other apps are connected, so one stolen key cannot silence the rest.413: oversized/compressed body.408: body deadline.429: persisted credential budget; honor `Retry-After`.503: disabled, busy or unavailable receiver/store. Do not retry invalid data forever; retry temporary failures with bounded backoff and the same event IDs. Durable sender buffering, quarantine and managed retry remain GRAY-002 work.

## Rotate, revoke and recover

Rotation is issue a replacement for the same source, distribute it through a private channel, verify delivery, then revoke the old ID. The credential file contains its non-secret `id`; put that ID into a private revoke input:

```json
{"id":"the-issued-credential-UUID"}
```

Run `SENTINEL_COLLECTOR_FILE=<private-revoke-input> npm run collector:operator -- revoke` with offline admin configuration. Revoke is idempotent for an existing ID and audited once. Revocation remains possible at a full audit quota: emergency revocation can add at most one record per lifetime credential (maximum32 above the nominal quota); repeated revoke does not append another. New issue/ingestion still respect the nominal quota. Ingestion that has already acquired its credential lock may finish before revocation commits; after revocation completes, subsequent batches are denied. A grant obtained before revocation cannot start a later ingestion successfully.

Encrypted database backups include credential hashes. Restore revokes all restored collector credentials so a snapshot cannot resurrect later-revoked access. Issue fresh credentials after a recovery drill. Stop the receiver to roll back application code; keep migration006 in place and revoke credentials rather than dropping tables or rewriting migration history. No automatic destructive down migration is provided.

## When an app stops sending

The server looks every 30 minutes and tells administrators, under the bell and by email, about three things:

| What | When |
|---|---|
| An app went quiet | After 36 hours if it sent something on each of the seven days before, after three days if it did on four to six of them, otherwise after seven days and at most once in 30 days |
| A key ends soon | Within the last seven days of a key that lasts longer than eight days |
| A key has ended | Within a week after the key that the app last used has ended, also when a new key was made but not installed |

A new key starts the wait for a quiet app again. Contact means that the app used one of its keys, also when its events were not kept. Someone who holds a stolen key can therefore keep an app looking alive. An app that never used its key, or whose key was cancelled, is not reported. At most five of these emails go out in a day for a workspace, apart from those about findings. The email setting for findings applies: with "High only", a quiet app that did not send every day and a key that ends soon are shown under the bell only.

## The weekly summary

On Monday from 07:00 South African time, administrators get one email about the seven days before: how many findings there were and how many are still open, the three most frequent, the apps that stopped sending, how many events were kept and how full the workspace is. It also comes after a calm week, which shows that Veycord still receives something. It contains no event text, addresses or account names.

- Only a workspace with an app that was connected before that Monday morning and used its key within 30 days gets it. When every app has been silent for longer, it stops.
- An email that cannot be delivered is tried again after an hour and after another four. A server that is off from Monday 07:00 until Tuesday 07:00 skips that week.
- It says so when events were refused because there was no space, since nothing checked those.
- An administrator can turn it off in Settings, at most five times in 24 hours. The other administrators get an email about that, and it is recorded in the activity log, and is separate from the setting for findings.

## Evidence and remaining work

See [Graylog adoption tickets](tickets/GRAYLOG-ADOPTION.md) and `docs/audit/collector-foundation.json` for exact local verification. No production/private lab migration, hosting, GitHub push or publication was performed. Persistent sender spool, processing pipelines, independent review and service-wide abuse/operations evidence remain open. The in-app source view reports key status and expiry, not end-to-end source health or guaranteed delivery. Finance source/build separation and PR16's draft release gates are unaffected.

## OSV-Scanner dependency report

The Node collector also accepts a bounded OSV-Scanner JSON result through `POST /api/collector/v1/osv-scans`. Create a dedicated source key named `osv-scanner` in Account → Your connections. This route accepts only that source-bound key. It stores normalized vulnerability events in the existing tenant-scoped event store and creates Findings with CISA KEV status. See [OSV-Scanner integration](OSV-SCANNER-INTEGRATION.md) for the report envelope, limits, and setup.

## Normalized web application telemetry

Send these categories with the normal source-bound Events collector. Populate policy fields from a reviewed baseline or audit source. The receiver selects the fields shown here and discards raw content and additional attributes for these categories.

| Category | Required attributes besides category | Trigger |
| --- | --- | --- |
| `web_process_start` | `parentImage`, `processImage`, `baselineId`, boolean `approvedChild` | A listed web server parent started a child outside the approved baseline |
| `application_secret_access` | `actor`, `protectedResource` (logical identifier), `policyId`, `action` (`read`, `list`, or `write`), boolean `expectedActor` | The source reported access by an unexpected actor |
| `development_listener` | `service`, `policyId`, IP `address`, integer `port`, boolean `localOnly` | A local-only development service bound to a non-loopback IP |
| `administrative_api_audit` | `actor`, `service`, `action`, `routeTemplate`, `policyId`, `result` (`allowed` or `denied`), integer `deniedCount`, boolean `expectedAction` | An allowed action was unexpected or the audit source reported at least five denials |

Host process, secret access, listener, and administrative telemetry require upstream instrumentation. The rules evaluate events as supplied. Internet reachability and unusual activity across separate events require additional evidence.
