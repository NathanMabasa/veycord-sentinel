# Build Map and Traceability

This is the implementation map from product brain to buildable work. Each feature links to its user job and security/architecture notes. Build vertical slices in dependency order so every phase leaves a demoable, reviewable result.

## Current implementation evidence (2026-10-24)

- **Public demo:** fixture console and read-only `/api/v1`, with browser-local demo state.
- **Private foundation:** `/workspace` and `/api/private/v1` through Node/Hono, enabled only with server configuration; PostgreSQL events/findings/cases, authenticated bounded ingestion, six deterministic rules, keyset event pages, runtime-role checks and forced workspace RLS. See [[../02-Architecture/Private Deployment Decision]], [[../03-Security/Detection Coverage]], `docs/PRIVATE-WORKSPACE.md` and batch 002 tickets.
- **Detection revision slice (batch005):** protected current-build catalog with authored owner/license/version/experimental metadata; newly evaluated findings persist the revision, legacy findings retain unknown, positive/negative/missing-field and recovery evidence. See `docs/DETECTION-RULES.md` and batch005 tickets.
- **WordPress source adapter (alpha):** lightweight plugin offers a bounded local activity view and, separately, opt-in delivery of privacy-minimized sign-in/admin event batches to the private collector. It is runtime reporting only; it does not scan code/configuration, correlate attack sequences, or repair sites. See `docs/WORDPRESS-INTEGRATION.md` and `integrations/wordpress/veycord-sentinel/`.
- **Console navigation (batch006):** grouped native links, reloadable page/evidence destinations, optional rail, honest workspace switcher and keyboard search in focused modules. See `docs/tickets/BUILD-BATCH-006.md`; broader feature decomposition and assistive technology review remain open.
- **Web app source-check prototype (2026-11-30):** the public browser demo offers an authored TinyCart sample run and bounded user-selected source files with three narrow pattern prompts. Source is read in-browser only and result output omits source lines/secret values. Rule IDs, provenance/limitations, file bounds, authored positive/negative/edge fixtures, and sample consistency now have focused unit coverage. `npm run test:unit` passed 61 tests; production build passed. This is not a full scanner, AST analysis, deployed-site check, or vulnerability verdict. See [[../00-Product/Web App Security Product Plan]], `src/features/demo/ProjectChecks.tsx`, and `tests/project-checks.test.ts`.
- **Web app manifest/config review (2026-11-30):** extends the same bounded browser-local check to selected `package.json` and Vite config files. It prompts on broad/direct-source dependency declarations, selected install lifecycle hooks, literal production source maps, and Vite development host binding. It does not inspect lockfile integrity, package advisories, emitted build artifacts, or actual network exposure. Focused tests and full unit/build verification are recorded with the current milestone in [[../00-Product/Web App Security Product Plan]].
- **Pre-server readiness sequence (2026-11-30):** [[../00-Product/Pre-Server Readiness Checklist]] separates product beta work, a private synthetic deployment rehearsal, a restricted real-telemetry pilot, and hosted multi-tenancy. Remote real-data use remains gated; the next implementation slice is a reproducible synthetic deployment rehearsal on an operator-selected target.
- **Invitation-only college workspaces (2026-12-08):** private Node signup now requires an email-bound, one-time invitation; workspace admins can invite teammates. Verified workspace membership sets request-scoped store/RLS/budget context, and collector token hashes resolve to one tenant before ingest. Workspace directory labels, invite creation/redemption and cross-gateway collector isolation have disposable PostgreSQL coverage. This is not Cloudflare Worker hosting or production multi-tenant approval; proxy, privacy, operations, cross-surface isolation and independent review remain open. See [[../02-Architecture/Web Hosting Strategy]], [[../00-Product/Pre-Server Readiness Checklist]], `docs/IDENTITY.md`, `docs/COLLECTORS.md` and batch013.
- **Trial source management and confirmed signup (2026-12-09):** the authenticated workspace has per-source web-app/WordPress keys with expiry/revocation and fresh-MFA admin actions; collector intake remains opt-in. New signup remains invitation-only and requires a one-hour email confirmation before invitation redemption grants membership. Cloudflare Turnstile is validated server-side for signup and confirmation resend. The local mailer uses Cloudflare Email Sending REST API; free-plan sending is restricted to verified destination addresses. Sending-domain setup, widget keys, migration005 and live deployment are still operator setup gates; the deployed service must not be described as email-verified until a live confirmation is tested. See `docs/COLLECTORS.md`, `docs/IDENTITY.md`, and migration005.
- **Rackzar/Cloudflare deployment kit (2026-12-08):** Node/PostgreSQL Compose services are running on the owner's Rackzar VPS with both listeners loopback-only. Runtime roles, eight migrations and identity schema are initialized; an email-bound admin invitation is stored privately on the server. The Cloudflare Origin CA certificate matches the server key, and local `/` and `/account` HTTPS checks pass with hostname/CA validation. The auth local-database policy mismatch was fixed and verified with 69 unit tests, 27 identity integration tests and production build. The Cloudflare zone is active but the app DNS route and Tunnel are not configured. Offsite backup/restore, public HTTPS/session flow, cross-surface isolation and independent review remain open. VPS capacity (2 vCPU, 4 GiB RAM, 58 GiB disk) is accepted for the owner-only synthetic trial with monitoring; this is not the invited-pilot baseline. See `docs/RACKZAR-CLOUDFLARE-DEPLOYMENT.md`, `docs/tickets/BUILD-BATCH-014.md`, and decision D-030.
- **Open gates:** collector deployment/reliability, privacy export/deletion, automatic retention, offsite/scheduled recovery, hosted operations, high-volume benchmark, external audit anchoring and independent cross-tenant security review. Scope and limitations are part of acceptance, not implied completed controls.

No production-readiness or real-telemetry approval is established by this foundation.

## Workstream A — Product foundation

1. Repo standards: license decision, README, contribution guide, security disclosure, code of conduct, release policy, support matrix.
2. Architecture records: hosted/self-hosted boundaries, data flow, event model, tenancy model, backend benchmark decision.
3. Demo fixtures: synthetic events with clear license and provenance.

References: [[Product Thesis]], [[Free and Open Source Model]], [[Project Operations]], [[Decision Register]].

## Workstream B — Event source to searchable data

1. Define versioned Veycord envelope and field mapping (timestamp + observed time, source, tenant, event category, raw payload pointer, normalized attributes, parser version).
2. Deploy a minimal OpenTelemetry Collector Contrib config with one local source and one OTLP path.
3. Add authenticated ingest credential issuance and revocation, request/batch bounds, quota accounting, durable acknowledgement behavior.
4. Queue events; parse/normalize with fixture coverage and malformed-event quarantine.
5. Implement search-backend adapter after [[Data Plane Decision and Benchmark]].
6. Add source health and ingest lag.

References: [[Component Guide]], [[Data and Detection Standards]], [[Threat Model Starter]], [[Security Requirements]].

WordPress adapter first slice (local alpha): a source-bound WordPress plugin uses the collector credential and bounded canonical event receiver. Persistent sender spool, source-health dashboard, multi-event correlation and failure-proof delivery remain open. The web app code/configuration checker is separate product work and is not implemented by the plugin.

## Workstream C — Analyst experience

1. Overview with source health, event rate, detections due, alerts needing triage, and case updates.
2. Explore: time range, text, filters, field panel, pagination, event detail, raw/normalized toggle, query plan/limit feedback.
3. Save a search; visualize it on a dashboard; create an alert from it.
4. Detection library: metadata, rule editor/import, mapping preview, validation, test, enable/pause state.
5. Alert review: why fired, evidence, related events, disposition, assign/acknowledge.
6. Case: timeline, notes, linked alerts/evidence, audit trail, export.

The public demo implements fixture exploration and local alert/case interactions. The private foundation adds durable findings/cases, paginated event search, fixed-window activity analytics and a mutation audit view. Detection authoring/scheduling, per-user audit and a case timeline remain pending.

References: [[Information Architecture]], [[Competitor Workflow Notes]], [[What Makes a Strong Splunk Alternative]], [[First Run and Learning Path]].

## Workstream D — Hosted tenancy and Cloudflare service

1. Workspace lifecycle, membership, roles, secure sessions and recovery.
2. Tenant boundary enforced in API and search adapter; cross-tenant isolation model written and reviewed.
3. Usage/retention quotas; safe reject/back-pressure semantics; cost budget alarms.
4. Export, deletion, archive/index/backup expiry coordination.
5. Data location and subprocessor disclosure; private beta operations runbook.

References: [[Web Hosting Strategy]], [[POPIA and Government Readiness]], [[Security Requirements]], [[Threat Model Starter]].

## Workstream E — Open source, operations, and career portfolio

1. GitHub releases with checksums/signatures and SBOM.
2. Local self-host install and demo path; backup/restore and upgrade runbook.
3. Detection-as-code CI: lint metadata, resolve license, map fields, execute positive/negative fixtures, report drift.
4. Public docs/landing page and synthetic demo.
5. Architecture diagrams, threat model, security control evidence matrix, benchmark report, known limitations.

References: [[Free and Open Source Model]], [[Project Operations]], [[Phased Roadmap]].

## Build order / dependencies

```text
Repo + threat model + synthetic fixture
       ↓
OTel collector → ingest auth/quota → queue → parser/normalize → measured backend
       ↓                                                  ↓
source health → search/explore → detections + tests → alerts → cases/export
       ↓                                                  ↓
hosted tenancy hardening + retention/deletion + operations evidence
       ↓
invited real-data pilot → independent security review → controlled availability
```

## Release gate matrix

| Gate | Minimum evidence | Blocks |
|---|---|---|
| Technical proof | Reproducible end-to-end synthetic vertical slice; backend benchmark | Backend commitment |
| Data integrity | Duplicate/retry/outage/late-event behavior documented and measured | Real-data pilot |
| Tenant security | Cross-tenant tests across API/search/export/queues/archive/jobs; independent review | Hosted customer telemetry |
| Privacy | Data inventory, retention/deletion proof, residency/subprocessor disclosure, POPIA terms review | Public hosted sign-up |
| Operations | Cost budgets, alerts, incident process, backup restore, recovery and quota behavior | Public hosted sign-up |
| Open-source release | License inventory, notices, SBOM, signed artifacts, security policy | Public release |

## Definition of done for any vertical slice

- User job is demonstrated end-to-end with synthetic fixtures.
- API and data schema are documented and versioned.
- Failure and degraded states appear in UI/metrics.
- Tenant authorization is explicit and server-side.
- Sensitive data is not exposed in logs, traces, analytics, or errors.
- Limitations, operational steps, and rollback are documented.
- Security impact and dependency/license impact are recorded.
