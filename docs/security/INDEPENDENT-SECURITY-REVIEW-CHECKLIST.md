# Independent Application Security Review Checklist

**Purpose:** Give an independent reviewer a consistent, evidence-led review of the Veycord Sentinel application, including its private Node/Hono server, PostgreSQL data layer, identity flows, collector API, public Cloudflare Worker, build pipeline, and deployment configuration.

**Status:** Review guide only. It is not an authorization to test a live system, a certification, or a claim that any control has passed. Record each item as **Pass**, **Finding**, **Not tested**, or **Not applicable**, with evidence. OWASP ASVS 5.0 Level 2 is the planning baseline in the project security requirements; verify the applicable ASVS version and scope with the assessor before mapping controls. Do not claim ASVS, Cisco, POPIA, or production certification from this checklist.

## 1. Rules of engagement and evidence

- [ ] Record reviewer identity/qualification as provided, review date, repository URL, commit SHA, branch, build identifier, and application version.
- [ ] Define authorized targets in writing before active testing: local checkout, isolated staging hostname, IPs, API paths, accounts, test window, and permitted techniques. Repository ownership does not by itself authorize testing third-party infrastructure.
- [ ] Default to source review and an isolated, disposable staging deployment. Do not perform destructive, availability, persistence, credential-stuffing, or high-volume testing on production without explicit written scope and safeguards.
- [ ] Use synthetic events and test identities only. Never copy real customer telemetry, personal information, credentials, recovery links, or production secrets into review notes or fixtures.
- [ ] Capture reproducible evidence with timestamps and affected commit/config. Redact cookies, bearer tokens, passwords, email verification/reset links, collector keys, personal data, and sensitive event payloads.
- [ ] For each check, record status, tested component, evidence reference, limitations, and retest result. “Not tested” is not a pass.
- [ ] Keep exploit details for exploitable vulnerabilities in the agreed private report channel; do not publish them in the public assurance ledger.

## 2. Architecture and threat boundaries

- [ ] Trace public website/demo/Worker separately from the private Node gateway and PostgreSQL service; confirm private endpoints and credentials are not bundled into public assets or Worker configuration.
- [ ] Draw trust boundaries and data flows for browser → gateway → identity/session → workspace API → PostgreSQL, and application server → collector intake → storage → background/retention/backup paths.
- [ ] Identify sensitive assets: session and MFA material, invitation/reset tokens, collector credentials, workspace membership, events/findings/cases, audit records, database credentials, backup archives, and encryption keys.
- [ ] Review the current threat model against deployment reality, including operator/admin abuse, cross-workspace access, compromised source application, malicious event content, parser/resource exhaustion, dependency compromise, and backup theft.
- [ ] Confirm unsupported product claims are absent: no implied endpoint protection, live URL scanning, automated remediation, feature parity, compliance, or security certification unless implemented and independently evidenced.

## 3. Identity, authentication, sessions, and account recovery

- [ ] Review invitation and any enabled self-service signup paths, email verification, Turnstile validation, MFA enrollment/verification, password change, password reset, session listing/revocation, and sign-out behavior.
- [ ] Confirm no default/shared production passwords, one-time setup is bounded and disabled after use, and privileged users must complete the required MFA gate.
- [ ] Verify password hashing parameters and library use; enforce sensible password length limits without truncation or unsafe normalization.
- [ ] Check login, signup, verification resend, MFA, reset, and invite endpoints for throttling, abuse controls, safe errors, and account enumeration differences.
- [ ] Verify reset/verification/invitation tokens are random, single-use, time-limited, stored safely, invalidated on use/revocation, and not exposed in logs, analytics, referrers, or error output.
- [ ] Inspect cookie flags (`Secure`, `HttpOnly`, `SameSite`), session rotation/expiry, logout invalidation, origin handling, CSRF defenses on state-changing requests, and trusted proxy configuration.
- [ ] Check MFA code replay/rate limits, recovery-code storage and one-time use, enrollment reset authorization, and session revocation after sensitive changes.
- [ ] Confirm email delivery failures do not accidentally disclose tokens or leave accounts in an unsafe state; verify production mail configuration and sender-domain controls.

## 4. Authorization and workspace isolation (server-side)

- [ ] Build an authorization matrix for unauthenticated, viewer, analyst, admin, operator/service identity, and collector credential actions. Compare every route and method with the matrix.
- [ ] Verify every API, query, export, object, mutation, background job, retention action, and administrative operation derives workspace scope from verified server-side identity/membership—not a client-supplied workspace ID alone.
- [ ] Attempt cross-workspace access using changed path IDs, query parameters, headers, request bodies, cursors, batch items, exports, and stale sessions in isolated staging.
- [ ] Confirm database row-level security is enabled and forced where intended, policies fail closed when request context is absent/invalid, and pooled connections cannot leak scope between requests.
- [ ] Review database role grants and owner/bypass-RLS privileges. Confirm app runtime credentials cannot alter schema, bypass RLS, or perform operator-only maintenance unless required and documented.
- [ ] Verify case, finding, event, source, invite, and member IDs cannot be used as insecure direct object references across workspaces or roles.
- [ ] Confirm role changes/removals take effect promptly for existing sessions and queued work; review authorization checks again at job execution time.
- [ ] Ensure authorization denials are safely audited without leaking whether another workspace’s records exist.

## 5. API, input validation, and abuse resistance

- [ ] Inventory all routes in the public Worker, private gateway, identity service, and collector API; note authentication, authorization, validation, rate limit, and response-size controls per route.
- [ ] Verify strict method/content-type handling, JSON parsing behavior, schema validation, unknown-field handling, and safe error responses.
- [ ] Check configured bounds for body size, event count/size, nesting/depth, strings/attributes, query windows, pagination, batch size, concurrency, storage/retention, and execution time. Confirm limits apply before expensive parsing/storage work.
- [ ] Review SQL/query construction for parameterization and allowlisted sort/filter fields. Check injection risks in search, IDs, timestamps, JSON attributes, and migration/operator utilities.
- [ ] Review XSS defenses where event fields, filenames, URLs, errors, or case notes are rendered; verify escaping, safe DOM APIs, CSP, and URL/link schemes.
- [ ] Review SSRF and URL-fetch behavior. URL review must remain local/structural unless a separately authorized, hardened fetch service exists; test blocks for loopback, private, link-local, metadata, redirect, DNS rebinding, and non-HTTP schemes if outbound fetching is implemented.
- [ ] Check path traversal, archive extraction, file upload, CSV/formula injection, prototype pollution, parser differentials, regex denial of service, and decompression/resource bombs where relevant.
- [ ] Confirm event payloads and detection content are treated as data: no shell, SQL, template, rule, or code execution from submitted content.
- [ ] Verify distributed or per-credential rate limits cannot be trivially bypassed with alternate paths, forwarded headers, credential rotation, or parallel requests; document deployment limits.
- [ ] Confirm idempotency/retry behavior prevents duplicate effects where promised, and partial batch failures are explicit and safe.

## 6. Collector credentials and integrations

- [ ] Confirm collector secrets are high entropy, shown only at creation, stored hashed or otherwise safely, scoped to one workspace/source and ingest-only permissions, and never accepted for read/admin routes.
- [ ] Verify expiry, rotation, revocation, source binding, and immediate rejection after revocation; test parallel credential use and repeated invalid attempts within agreed bounds.
- [ ] Check credentials are not placed in URLs, browser storage, source-controlled examples, WordPress settings exports, logs, exceptions, or analytics.
- [ ] Review WordPress plugin capability checks, nonce/CSRF protection, secret storage, TLS verification, bounded queue/retry behavior, opt-in defaults, uninstall/data deletion behavior, and minimum supported versions.
- [ ] Confirm integration examples use synthetic payloads and server-side secret stores, include size/rate limits, and do not encourage exposing collector keys to browser code.

## 7. PostgreSQL, migrations, audit, retention, and recovery

- [ ] Review schema constraints, foreign keys, workspace scoping, RLS policies, indexes, transaction boundaries, and migration ordering/rollback behavior.
- [ ] Run migrations against a disposable database from empty and supported prior schemas; verify least-privilege runtime access and safe failure on partial migration.
- [ ] Check audit coverage for authentication, authorization denials, membership/role changes, credentials, configuration, exports, retention/deletion, backup/restore, and response actions; assess tamper resistance and actor attribution.
- [ ] Confirm user-controlled values cannot forge audit actors or mutate/delete protected audit records through runtime credentials.
- [ ] Review retention/deletion for event data, cases, audit records, logs, backups, and replicas; verify holds and dry-run/apply semantics do not over-delete.
- [ ] Inspect backup encryption, key separation, file permissions, archive limits, integrity/authentication before restore, restore target validation, and protection from path/symlink races.
- [ ] Perform a restore drill only in an isolated disposable environment using synthetic data; record recovery time, integrity checks, and any data loss.
- [ ] Verify database TLS/CA validation in hosted deployments, connection pooling/session-context reset, statement timeouts, disk alarms, and storage capacity behavior.

## 8. Browser, transport, and deployment configuration

- [ ] Check TLS termination, certificate renewal, HTTPS redirects, HSTS, secure cookies, trusted proxy headers, and origin/host validation.
- [ ] Inspect CSP, `frame-ancestors`/frame headers, MIME sniffing protection, referrer policy, permissions policy, CORS, and cache controls for private/authenticated responses.
- [ ] Confirm debug routes, source maps, dev servers, test accounts, permissive CORS, default credentials, and public database/admin ports are disabled or inaccessible in production.
- [ ] Review Docker image provenance, non-root execution, pinned base images, dropped capabilities, read-only filesystem where feasible, health checks, resource limits, mounted-volume ownership, and secret injection.
- [ ] Verify production Compose/network boundaries expose only intended services; PostgreSQL and private API are not public directly, and operational profile/tools are not reachable by normal users.
- [ ] Confirm public Worker configuration contains no private API/database/identity secrets and public endpoints cannot proxy requests into private services.
- [ ] Review firewall/security groups, SSH access, patch policy, host logging, time sync, disk monitoring, and backup permissions for the deployed server.
- [ ] Check staging and production configuration drift, secret rotation procedure, and whether emergency rollback preserves schema/data integrity.

## 9. Logging, privacy, and incident readiness

- [ ] Search application, reverse-proxy, database, email, and deployment logs for passwords, session cookies, MFA codes, reset links, collector keys, event bodies, and sensitive query values.
- [ ] Verify logs use safe structured fields, bounded untrusted values, access controls, retention limits, and no raw telemetry by default.
- [ ] Confirm event collection is minimized and documented; establish data classification, residency, retention, deletion, access/export, and breach response before real pilot telemetry.
- [ ] Check alerting for authentication abuse, authorization denial spikes, collector failures, database/storage exhaustion, backup failures, migration errors, and audit pipeline degradation.
- [ ] Review incident response contacts, vulnerability intake, severity/triage process, patch and disclosure plan, credential revocation, evidence handling, and customer notification responsibilities.

## 10. Build, dependencies, and source supply chain

- [ ] Review lockfile and direct/transitive dependency inventory for known vulnerabilities, license compatibility, maintenance health, install hooks, and unexpected packages.
- [ ] Verify CI runs the intended type, unit, database, integration, build, and security checks on the reviewed commit; record any skipped or flaky gates.
- [ ] Inspect GitHub Actions/workflows for pinned actions, least-privilege permissions, untrusted PR handling, secret exposure, artifact retention, and protected release paths.
- [ ] Confirm secret scanning/push protection, dependency update process, SBOM generation, artifact provenance/signing policy, and release checksum publication.
- [ ] Compare the deployed artifact/image to the reviewed commit and build pipeline; document any manual production modifications.

## 11. Findings and retest template

For every finding, include:

```text
ID and title:
Severity and rationale (impact + exploitability):
Confidence:
Affected commit, component, route/configuration:
Preconditions and required role:
Reproduction steps (authorized isolated target only):
Expected vs observed behavior:
Redacted evidence and timestamp:
Security/privacy/business impact:
Recommended remediation:
Owner and target date (if agreed):
Retest commit, evidence, and result:
```

Use a consistent severity method (for example, CVSS with version stated) and explain environmental factors. Avoid reporting a scanner alert as a confirmed vulnerability without validation. Keep exploit payloads and sensitive evidence private.

## 12. Closure and release decision

- [ ] Triage all findings with the maintainers; agree severity, scope, owner, and remediation or documented risk acceptance.
- [ ] Fix and independently retest exploitable Critical/High findings before exposing the affected service to real telemetry or a broader pilot.
- [ ] Re-run relevant regression and security checks against the exact release candidate; retain commit-linked evidence.
- [ ] Update `docs/security/ASSURANCE-MATRIX.md` with concise control status and evidence references, without secrets or exploitable detail.
- [ ] Update the threat model, product/security requirements, and deployment instructions where review evidence changes assumptions.
- [ ] Record remaining limitations and the exact decision on pilot scope; this checklist alone is not a go-live approval.
