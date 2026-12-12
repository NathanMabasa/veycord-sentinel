# Pre-server readiness checklist

**Purpose:** define what “ready to connect” means for Veycord Sentinel. This separates a synthetic deployment rehearsal from handling real telemetry and from operating a hosted multi-customer service. A successful local build or login is not production approval.

**Current decision (2026-12-08):** run a private, operator-only synthetic rehearsal on the current Rackzar VPS and scale when measured use requires it. Verified capacity is 2 vCPU, 3.8 GiB RAM, and 58 GiB root disk; this is below the planning baseline for an invited pilot and does not authorize real telemetry. Admin SSH key access and host firewall/SSH hardening are in place. Cloudflare zone/nameserver state, Tunnel, off-server backup location, and application services remain unconfigured. Keep the trial closed to external users and use synthetic data only. Do not send customer or other real telemetry to the remote instance until the real-data gates below have evidence and review. See `docs/RACKZAR-CLOUDFLARE-DEPLOYMENT.md`.

## Product path and limits

Veycord currently has two distinct paths:

- **Web app review:** local browser checks for a small set of selected source, `package.json`, and Vite configuration patterns. It does not upload code, traverse a project directory, prove vulnerabilities, suggest/apply patches, or verify a deployed site.
- **Sentinel event workspace:** a private Node/PostgreSQL application with an operator service-key API and invitation-only account flow with TOTP, recovery codes, college workspaces, workspace roles, request-scoped RLS and collector credential tenant binding. The public Cloudflare demo remains synthetic. Local integration evidence does not establish deployment readiness or hosted-service approval.

Do not imply that web app code findings are connected to runtime events. The WordPress connector is a separate source adapter and must follow its own packaging and security review.

## Gate A — product beta scope

| Item | Current evidence | Before calling the builder path beta-ready |
|---|---|---|
| Plain-English project review | Local pattern prompts and bounded manual file selection; authored synthetic sample | Define supported frameworks and file types; add explicit skipped-file and no-match explanation; test false-positive/negative examples with real maintainers' consent |
| Project-wide review | Not implemented | Design directory/file-picker traversal, ignore rules, symlink behavior, count/size/memory limits, and user-visible scan scope before implementation |
| Fix and verify | Not implemented | Show reviewed suggestion for one rule at a time; user applies it; recheck and record fixed/accepted/still-reviewing without automatic edits |
| Runtime connection | Private event API exists; no complete web-app onboarding and correlation flow | Document one supported app source, event schema, key issuance/rotation/revocation, test event, source health, disconnect, and data deletion |
| Dashboard workflow | Local account and analyst workspace features exist; deployment review pending | Walk through first alert/finding to investigation and resolution; review empty, failure, keyboard, mobile, and accessibility states |
| WordPress installable ZIP | Plugin alpha and docs exist | Build reproducible ZIP; validate WordPress coding/security rules, permissions, REST/nonces, uninstall behavior, outbound request controls, standalone mode, and connected mode; test clean install/upgrade/removal |

## Gate B — private synthetic server rehearsal

This gate can be done without customer telemetry. It proves deployment and operations only in an operator-controlled environment populated with synthetic records.

- [ ] Name the operator, target owner, environment, access boundary, backup location, and rollback contact.
- [ ] Build from a known commit with a clean dependency install; record Node/PostgreSQL versions, migration state, and artifact checksum.
- [ ] Deploy UI/API and PostgreSQL on private network boundaries; only the intended HTTPS endpoint is reachable. Do not expose PostgreSQL or the operator service-key API to the public internet.
- [ ] Use server-only secrets with separate identity/runtime/admin roles. Confirm no secrets in browser assets, source maps, Git, logs, proxy access logs, or crash output.
- [ ] Exercise account provisioning, MFA enrollment/recovery, role checks, session expiry/revocation, rate limits, and unauthorized requests through the actual proxy/TLS path.
- [ ] Ingest synthetic events; verify search, findings, case workflow, audit, quota rejection, retention, export/deletion behavior, and safe failure states.
- [ ] Take encrypted backup, restore it into a clean isolated database, and verify records and access controls. Record recovery time and key separation.
- [ ] Verify monitoring for service/database health, disk and connection saturation, failed logins, ingest rejections, quota exhaustion, backup age, and restore failure; assign alert response ownership.
- [ ] Test upgrade and rollback from the preceding schema/build. Confirm maintenance credentials are not available to the serving process.
- [ ] Record limitations and close critical/high deployment findings before any external use.

The local identity and private API suites are useful evidence but do not prove proxy, TLS, server-secret, host firewall, disk, backup, or monitoring behavior on a remote target. See `docs/IDENTITY.md`, `docs/PRIVATE-WORKSPACE.md`, `docs/OPERATIONS.md`, and `docs/BACKUP-AND-RESTORE.md`.

## Gate C — restricted real-telemetry pilot

Requires Gate B plus a bounded, explicitly authorized pilot. Keep it private and single-operator/single-customer until independent review accepts the account and data boundaries.

- [ ] Define data inventory, purpose, lawful handling/contract terms, sensitive-field minimization, redaction, retention, export/deletion, backup expiry, and incident notification responsibilities.
- [ ] Review authentication/MFA, account recovery, per-object authorization, audit attribution, session/cookie settings, CSRF/origin behavior, and abuse controls on the deployed configuration.
- [ ] Establish physical storage/disk budgets, sustained and burst ingestion limits, query time/cost limits, concurrency behavior, backpressure, and operator alarms.
- [ ] Demonstrate deletion across primary tables, derived findings/cases, exports, backups, and any queues/archives; document residual expiry windows.
- [ ] Complete a threat-model refresh and an independent security assessment against the selected ASVS verification plan; resolve critical/high findings and track accepted residual risks.
- [ ] Obtain explicit operator/customer approval for this exact environment and data source before onboarding it.

## Gate D — hosted multi-tenant service

This is a separate release gate, not an automatic extension of the self-hosted pilot.

- [ ] Extend the local tenant-isolation slice and independently review every API, query, export, object key, queue, scheduled job, audit read, and recovery operation before hosted use. Current integration coverage includes workspace API reads, invitation roles, and credential-scoped ingestion.
- [ ] Implement workspace lifecycle, memberships/roles, revocable source-scoped credentials, durable distributed quotas, abuse controls, and safe billing/cost caps.
- [ ] Publish region, subprocessors, retention, deletion, backup lifecycle, privacy terms, support/security contact, incident process, and service limits.
- [ ] Complete independent review, operational readiness, recovery drills, load/cost benchmarks, signed release/SBOM provenance, and controlled invitation-only pilot.

## Sequence and first action

1. Finish the beta workflow gaps in Gate A without expanding the data boundary.
2. Select the operator-controlled synthetic target and complete Gate B.
3. Review evidence and decide whether a restricted real-data pilot is appropriate.
4. Treat hosted multi-tenancy as a distinct product and architecture decision.

**First implementation slice:** `Dockerfile`, `infra/compose.production.yml`, and `scripts/create-deploy-secrets.mjs` prepare the selected Rackzar/Cloudflare deployment. Host access has now been hardened and a source snapshot staged; Docker, the application/database, Cloudflare Tunnel, and recovery destination remain to be configured. Use the deployment runbook to complete the private synthetic rehearsal. It must not open database/app inbound ports or ingest real telemetry before Gate C approval.

## Related notes

[[Web App Security Product Plan]] · [[../02-Architecture/Private Deployment Decision]] · [[../02-Architecture/Web Hosting Strategy]] · [[../03-Security/Security Requirements]] · [[../03-Security/Threat Model Starter]] · [[../09-Engineering/Build Map and Traceability]]
