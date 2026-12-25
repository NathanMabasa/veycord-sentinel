# Veycord Sentinel — product finish board

**Board owner:** Veycord project owner / Codex implementation support  
**Last scoped:** 2026-12-14  
**Purpose:** keep product, interface, signup, security, and launch work in one reviewable sequence. This is a delivery plan, not evidence that any open task is already complete.

## Product scope for the first usable release

Veycord helps a web application builder understand a small set of security review prompts and selected runtime activity in plain English. A person should be able to learn with clearly labeled sample data, connect one of their own supported sources, see that source deliver an event, understand a rule-based finding, and decide what to check next.

The primary audience is a non-specialist web app builder or a small team. The product explains evidence; it does not promise that an app is secure, automatically repair code, or certify POPIA/GDPR compliance. Local project review and runtime monitoring are separate paths and must be labeled as such.

### In scope for the first usable hosted trial

- Main public site at `veycordsentinel.com`; private account and workspace at `app.veycordsentinel.com`.
- Sample learning path using synthetic data, clearly separated from the private workspace.
- Bounded, local project checks with visible limits and plain-English explanations.
- Email-confirmed account creation, anti-abuse checks, MFA enrollment, recovery path, and workspace membership.
- A new user can connect one supported web-app source, send a synthetic test event, and see the received event/source status in their workspace.
- WordPress plugin install package with a plain explanation of standalone and Sentinel-connected modes.
- Review findings and create/update an investigation case using evidence from the selected workspace.
- Clear disconnected, setup, loading, empty, error, and success states on desktop and mobile.
- Security and operations evidence for the exact deployed version and its trial limits.

### Explicitly deferred

- Veycord-operated VPN service or traffic-routing client. A customer-configured VPN activity connector can be reconsidered after the core trial journey works; it would ingest selected logs from a VPN the customer already operates.
- In-app AI until the data path, provider, retention, opt-in, and synthetic evaluation plan are decided. OpenCode remains a maintainer tool.
- Broad website crawling, full codebase scanning, automatic fixes/deployments, response automation, enterprise SSO, high availability, high-volume data lake, universal source coverage, and compliance/certification claims.
- Public unmoderated signup before the single-user trial gates below pass.

### Next detection sprint after the first-user gates

The owner has prioritized five web-application signals. These are roadmap items, not current capabilities. Build scanner-inventory-to-CISA-KEV correlation first (P1), then web-server child-process activity and application-secret access (P1), followed by development-server exposure and unusual administrative API activity (P2). Their source contracts, safeguards, and acceptance criteria are in the [Detection Roadmap](tickets/DETECTION-ROADMAP.md); backlog tickets are SEN-1006-B and SEN-1003-D through SEN-1003-G.

## User journey we are finishing

```text
Public site
   ├─ Try a synthetic sample ──> learn what a finding means
   └─ Create account ──> verify email + Turnstile ──> enroll MFA
                                                  ↓
                                           private workspace
                                                  ↓
                          choose supported app/source → configure key/plugin
                                                  ↓
                              send synthetic test event → confirm receipt
                                                  ↓
                   understand finding → review evidence → track a case
```

The sample is never presented as telemetry from the user's live site. The private workspace must not invent events, findings, source health, or counts to make an empty account look active.

## Board and exit criteria

Status meanings: **Open** = no current evidence of completion; **In progress** = implementation exists but an acceptance item remains; **Ready to verify** = code is present but needs rendered/deployed evidence; **Blocked** = external configuration, owner input, or independent review is needed; **Done** = acceptance evidence is recorded for the current release candidate.

| ID / priority | Work | Current evidence | Status | Acceptance evidence |
|---|---|---|---|---|
| UX-01 / P0 | Lock the first-release story and navigation | Product brain centers web app builders; public and workspace surfaces are separate; public header now offers Sign up beside Sign in and the account route can open on signup | In progress | Each navigation item maps to a supported task; no candidate capability is labeled available; public site links directly to sample, connection guide, and sign-in; verify the signup path in the rendered app |
| UX-02 / P0 | Complete one visual system | Dark palette and brand assets are being consolidated; public, account, and workspace still need a cross-route audit | In progress | Correct transparent/appropriate logo use; consistent type scale, spacing, controls, focus, surfaces, and page headers; no live-status decoration without actual state; responsive review at desktop, tablet, 390px and 320px |
| UX-03 / P0 | Finish plain-English overview | Workspace has API-backed findings, source activity, counts, analytics, and cases; a live authenticated user review is outstanding | Ready to verify | First viewport answers “what needs review / what does it mean / what can I do”; evidence and limits are visible; source and counts link to their detail pages; no squashed controls or unexplained acronyms |
| UX-04 / P0 | Make first connection understandable | Account/source-key management and WordPress guidance exist; test-user journey is not proven end to end | In progress | From an empty workspace, user chooses a supported source, sees exact setup steps and key warning, sends test data, confirms a stored event, and sees truthful source activity; failure and retry instructions are usable |
| UX-05 / P0 | Make authentication and first run coherent | Session/MFA/self-signup code exists locally; provider configuration and live-user verification remain gates | Blocked on deployed config | Signup, mailbox verification, MFA enrollment, workspace creation, sign-in, sign-out, recovery, and access revocation succeed in the deployed browser; role and workspace restrictions are verified |
| API-01 / P0 | Prove one source vertical slice | Collector API and WordPress ZIP are present in this checkout; running VPS snapshot may differ | In progress | Pin release commit and migration state; install plugin cleanly; use a dedicated source credential; send bounded synthetic event; verify persisted event, finding (where rule matches), source receipt and safe rejection cases |
| API-02 / P1 | Clarify other web-app connection paths | Candidate sources are listed separately from supported sources | Open | Document one generic server-side API/webhook recipe with schema, auth, limits, retry/duplicate behavior, key rotation/revocation, and test event; expose only adapters actually supported |
| SEC-01 / P0 | Review identity, session, and abuse controls | Local implementation and tests are described in `docs/IDENTITY.md`; remote email/Turnstile and real browser signup remain unverified | Blocked on provider + live evidence | Confirm deployed email and Turnstile settings; verify confirmation-before-workspace, request limits, MFA, session expiry/revocation, CSRF/origin, recovery, and generic errors; inspect logs for secret/PII leakage |
| SEC-02 / P0 | Prove tenant and role boundaries | Workspace-scoped API/RLS and local tests exist; independent operation-wide review is still required | In progress | Two synthetic workspaces/users; attempt foreign IDs and cross-tenant reads, writes, collector routing, cases and exports; verify deny-by-default across every implemented route and stale membership |
| SEC-03 / P0 | Harden deployed host and edge | SSH key-only/root-disabled and UFW are recorded; app private binding and Tunnel are recorded in deployment history | Ready to verify | Re-read live SSH, firewall, listeners, Tunnel origin/TLS, app headers, database non-public binding, secret permissions, updates, and admin access; capture redacted evidence against the exact release |
| SEC-04 / P0 | Recovery, retention, and privacy lifecycle | Local encrypted backup/restore work exists; off-server recovery and full deletion lifecycle are open | Blocked on operations | Encrypted backup leaves the VPS; restore into isolated DB; record recovery time; prove retention/deletion limits and document backup expiry, data inventory, region, subprocessors, privacy/support contacts |
| SEC-05 / P0 | Run independent security review | Checklist exists; no review authorization/scope/evidence is attached to this board yet | Open | Define authorized targets and test window; run chosen ASVS/security review against local release and separately scoped deployed endpoint; resolve critical/high findings; document residual risk. Do not call this “100% secure.” |
| OPS-01 / P0 | Release and rollback discipline | Deployment script/build exist; live app may not match the current working tree | In progress | Reproducible clean build from recorded commit; pre-migration backup; schema status; health/login check; documented rollback; artifact/source checksum; no secrets copied into build or public Worker |
| OPS-02 / P0 | Trial monitoring and limits | Request/resource controls exist in part; owner alert response and deployed dashboards are not proven | Open | Set and test disk/DB/CPU limits, signup/ingest caps, backup-age and failed-login alerts, Tunnel/app/database health, incident contact and response steps; document single-node outage limitations |
| REL-01 / P0 | Onboard one external test user | Prior live notes report signup disabled and no configured email sender or Turnstile site key at last check (2026-12-11) | Blocked on configuration | One owner-approved person uses a real mailbox; receives confirmation; confirms account; enrolls MFA; connects a test source; sees a synthetic event and plain-English finding; reports confusion/bugs; account/data can be revoked/deleted |
| REL-02 / P0 | Decide whether to open signup beyond the test | Provider settings are on the server. The owner decided on 2026-12-25 to open the free pilot without waiting for a lawyer's review (D-063) | Approved; prove it with a real sign-up | Enable only after rate/abuse, privacy terms, deletion, support, backup, cost, and security gates pass; monitor caps and provide a clear stop/disable path |
| REL-03 / P1 | Prepare WordPress release | Installable plugin archive exists; coding-guideline, upgrade/removal, and connected/standalone review remain | In progress | Validate ZIP on clean supported WordPress install; check capabilities/nonces/sanitization/escaping/outbound HTTP/secret storage/uninstall/upgrade; verify standalone mode and Sentinel mode; publish version/checksum/docs |
| FUT-01 / P2 | Reconsider VPN activity connector | Roadmap candidate only; no VPN capability is implemented | Deferred | After core trial is stable, choose one provider/log format with license, field minimization, customer consent, transport, and source-health acceptance criteria |

## Release gates: when we try the first user

Do **not** use “the domain opens” as the signup gate. Start with one controlled test account only after all of these are true:

1. The deployed app commit is identified and matches the reviewed source; database migration and rollback state are known.
2. Signup is intentionally enabled, Turnstile is hostname-restricted, and confirmation email reaches a mailbox not pre-verified by the operator.
3. The user confirms email before a workspace is provisioned, then completes MFA; rate limits and duplicate/unconfirmed signup behavior are observed.
4. User can sign in, see an empty but helpful workspace, connect one supported source, deliver a synthetic test event, and view the resulting data without another tenant's access.
5. Owner can revoke the account/source key and remove test data under the documented retention/deletion behavior.
6. Off-server backup and isolated restore are proven; no critical/high security issue remains open; a named person can respond to a failed service or suspected incident.
7. The user is told this is a controlled trial, what data is collected, where it is stored, retention limits, and the current product/security limitations.

After one test user, review usability and failure evidence before inviting more. A broader public signup is a separate decision; the current VPS is single-node and the repository explicitly treats hosted multi-tenant operation as a distinct release gate.

## Working rules for this board

- Record completion only with evidence from the current code/deployed version. A historical check does not prove a later release.
- Keep test data synthetic. Never put real customer logs into screenshots, fixtures, reports, or AI prompts without separate authorization and sanitization.
- Do not run active testing against the VPS or public domain until the authorized scope, methods, window, and target are recorded. Local review and synthetic tests can proceed independently.
- Any UI change must preserve truthful empty/error states and server-side authorization; attractive mock data must be labeled as synthetic.
- Close the P0 journey before expanding into VPN, AI, broad scanning, or additional integrations.

## Source notes

- [Product thesis](brain/00-Product/Product%20Thesis.md)
- [Web app security product plan](brain/00-Product/Web%20App%20Security%20Product%20Plan.md)
- [Information architecture](brain/05-UX/Information%20Architecture.md)
- [Redesign checklist](REDESIGN-CHECKLIST.md)
- [Pre-server readiness checklist](brain/00-Product/Pre-Server%20Readiness%20Checklist.md)
- [Identity implementation and verification limits](IDENTITY.md)
- [Deployment and last recorded live checks](RACKZAR-CLOUDFLARE-DEPLOYMENT.md)
- [Security requirements](brain/03-Security/Security%20Requirements.md)
