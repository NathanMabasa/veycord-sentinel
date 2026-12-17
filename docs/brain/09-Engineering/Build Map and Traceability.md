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
- **Invitation-only college workspaces (2026-12-08):** private Node signup originally required an email-bound, one-time invitation; workspace admins can invite teammates. This remains the default policy. Verified workspace membership sets request-scoped store/RLS/budget context, and collector token hashes resolve to one tenant before ingest. Workspace directory labels, invite creation/redemption and cross-gateway collector isolation have disposable PostgreSQL coverage. This is not Cloudflare Worker hosting or production multi-tenant approval; proxy, privacy, operations, cross-surface isolation and independent review remain open. See [[../02-Architecture/Web Hosting Strategy]], [[../00-Product/Pre-Server Readiness Checklist]], `docs/IDENTITY.md`, `docs/COLLECTORS.md` and batch013.
- **Trial source management and confirmed signup (2026-12-09; D-032 clarification 2026-12-11):** the authenticated workspace has per-source web-app/WordPress keys with expiry/revocation and fresh-MFA admin actions; collector intake remains opt-in. Invitation sign-up requires an email-bound invitation and confirmation; optional self-service sign-up can be enabled by the installation administrator after email confirmation and Turnstile are configured. Cloudflare Turnstile is validated server-side for signup and confirmation resend. The local mailer uses Cloudflare Email Sending REST API; free-plan sending is restricted to verified destination addresses. Sending-domain setup, widget keys, migration005 and live deployment remain operator setup gates. Do not describe a deployed service as email-verified until a live confirmation is tested. See `docs/COLLECTORS.md`, `docs/IDENTITY.md`, and migration005.
- **Self-service password recovery (2026-12-11):** optional `/api/auth/request-password-reset` and `/api/auth/reset-password` routes use confirmed accounts, a distinct Turnstile action, database-backed hashed-address mail throttling, one-hour single-use Better Auth tokens, session revocation, audit, and a change-notice email. The UI exposes recovery only when email and Turnstile are configured. Schema009 and synthetic identity integration coverage pass locally. The VPS deployment, real provider delivery, accessibility browser run, Blue Defense scan and public edge verification remain open; no production-readiness claim follows from local checks. See `docs/IDENTITY.md` and `docs/RACKZAR-CLOUDFLARE-DEPLOYMENT.md`.
- **Private workspace UX and browser-local URL structure review (2026-12-11):** `/workspace` is separated from account settings; successful password/MFA sign-in routes to the workspace. Dashboard uses separate Overview, URL, Events, Findings, Cases, and admin Operations views; overview prioritizes latest activity and unresolved finding signals. Session status reflects data-load state. The URL helper accepts bounded HTTP(S) text and checks selected address structure locally; it performs no DNS lookup, request, crawl, or website assessment, and never renders query values. These signals are advisory and do not establish destination safety.
- **Plain-language finding guidance (2026-12-12):** the six authored experimental rules now have curated “In plain English,” “What to check next,” and benign-cause explanations in the private Findings view. The wording preserves the rules' actual input limitations and does not label an alert as a confirmed attack. Unknown/legacy rules receive no fabricated explanation. This improves understanding; it does not add detection coverage or make the current rules production-grade.
- **Source activity view (2026-12-12):** the private workspace now includes a Sources tab and an Overview summary backed by a tenant-scoped PostgreSQL aggregate for the last24 hours. It combines recent event receipt counts with the bounded managed-key inventory and displays active/expired/revoked/unmanaged key state. Admin, analyst, and viewer roles may read it. This shows recent receipt only; it is not an agent heartbeat, parse-success signal, source-to-server lag calculation, or delivery guarantee. `/source-health` rejects caller filters and returns no credential IDs or secrets. See `docs/PRIVATE-API.md` and the source-health contract tests.
- **SIEM capability boundary and sequence (owner direction 2026-12-12):** the target experience is understandable to nontechnical web-app owners, with simple supported-source setup and evidence-linked incident explanations. Today the private gateway has a bounded HTTP collector, an alpha WordPress adapter, six experimental single-event rules, capped PostgreSQL search, findings, and basic case notes/status. It does not yet offer a maintained multi-source collector catalog, source delivery health, multi-event correlation, a rule editor/scheduler, threat-intelligence enrichment, saved searches/visualizations, automated response, or measured high-volume search. Build in evidenceable slices: (1) guided source onboarding plus synthetic connection check and source-health/lag; (2) reviewed, consentful connector adapters and canonical field mapping; (3) analyst triage/assignment and case timeline; (4) multi-event correlation and versioned rule authoring/testing; (5) indexed/benchmarked search and retention/export lifecycle; (6) optional threat-intelligence enrichment and human-approved response playbooks only after privacy, reliability, and safety review. A vendor overview article is a feature reference, not an architecture or capability claim. See D-034 and the cited product-idea source in `docs/brain/08-References/Source Index.md`.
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
