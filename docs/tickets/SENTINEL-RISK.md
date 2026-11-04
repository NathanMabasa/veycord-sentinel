# Sentinel Risk execution tickets

Owner: Codex for implementation; owner review required for real-data policy, production scope and acceptance targets. Sprint order is a sequence, not a delivery-date commitment.

| Sprint / ticket | Scope | Acceptance / current status |
| --- | --- | --- |
| R0 / RISK-001 | Product thesis, fraud versus AML boundary, primary references and threat model | Research/decision note created; pinned dependency/dataset licensing and detailed threat model still open |
| R1 / RISK-002 | Veycord Financials entry and synthetic transaction/investigation dashboard | Candidate at /financials: search, review filter, reason codes, notes and review/reopen; typecheck/build and actual desktop/mobile/keyboard/accessibility checks required before Done |
| R1 / RISK-003 | Deterministic detection domain and scenario fixtures | Extract typed pure rules, rule revisions, stable alert IDs and integer-money validation; high-value/new-beneficiary, velocity and benign/boundary/out-of-order fixtures; no arbitrary fraud probabilities |
| R2 / RISK-004 | Private source-scoped transaction storage/ingestion | Versioned migrations, idempotency, bounded batches, existing MFA/RBAC, cross-workspace/source denial, audit and failure/replay evidence; no browser DB credentials |
| R2 / RISK-005 | Durable financial investigation lifecycle | Assignee/disposition/evidence timeline, required reasons, optimistic edits, reload and role-negative proof; demo notes must not be advertised as durable |
| R3 / RISK-006 | Cyber/financial evidence correlation | Explicit authorized identity mapping, authentication/device evidence, explainable windows and benign controls; source gaps visible |
| R3 / RISK-007 | Evaluation and responsible model experiments | Approved licensed synthetic data; pinned tooling; time/entity splits, precision/recall/PR-AUC/workload/latency; reproducible results before claims |
| R4 / RISK-008 | Pilot security and operations | Privacy/retention/redaction/export, backup/recovery, overload and independent assessment; production institution/policy review; no certification or goAML submission implied |

Current candidate uses existing libraries only. No real transaction ingestion, external dataset, trained model, bank integration or public Site deployment exists. Continue unresolved PR16 security/release gates alongside this module; do not merge it simply because a demo renders.

## Hosted-only correction / new prerequisite tickets

- RISK-009 [P0]: split private Finance product from public repository/build; inspect tracked source/history and bundler artifacts before any push. Finance branch is currently local-only. No destructive history rewrite without a concrete need/review.
- RISK-010 [P0]: server-enforced Finance access using existing login/MFA, entitlement/membership/role checks; deny anonymous/unentitled/cross-workspace access; no frontend-only guard or fake login.
- RISK-011 [P1]: dashboard Security/Finance switch, green Finance branding and clear sign-in/access/loading/error states. Explainable alerts and guided investigation are the core workflow.
- RISK-012 [P1]: homepage manual Security/Finance preview toggle and orange/green transition, motion preference support, responsive screenshots; synthetic marketing preview only. Update product pages with truthful availability and clear positioning.
- RISK-013 [P1]: accessible novice investigation flow with evidence, reason codes, suggested checks and explicit dispositions; persistence and audit only after private storage exists.

These supersede RISK-002's public working-demo direction. Do not push or publish the current locally committed Finance implementation as part of the open-source edition. Public promotional copy/previews and private authenticated functionality need separate build/review paths.

### 2026-10-30 progress

RISK-012 partial: local homepage now switches its clearly synthetic preview between orange Sentinel and green Finance, with novice review steps and truthful in-development availability. Build and real browser switching/branding checks passed; viewport fit passed320/768/1024/1440 after correcting tablet nav overflow. Public preview uses only marketing sample text and existing synthetic security events; no private financial rules/API are imported. No Site deployment or GitHub push. RISK-009/010/011 remain open: current local Finance prototype is not authenticated/private; do not publish this branch before source/build separation and real server access controls. Full keyboard/axe, default-motion and all-route regression remain before release.

### 4 November 2026 private lab

- RISK-009 verified the reviewed public source at PR17 head `3a6ed43` builds the synthetic Worker and excludes Finance modules. The local private branch now rejects `build:public` before touching the existing build output. Private repository provisioning remains open.
- RISK-010 implemented the private synthetic read endpoint. Better Auth MFA, active membership, analyst or administrator role and an explicit account-ID entitlement are required. The API uses the existing persistent workspace read budget and returns `Cache-Control: no-store`. The new regression covers anonymous and operator-key rejection, ineligible roles, absent entitlement, origin and query rejection, and membership revocation.
- RISK-011 verified the Security and Finance switch against a real disposable identity and PostgreSQL fixture. Finance shows loading, sign-in, entitlement, limit and service-error states.
- RISK-012 remains on the separate public review branch with the existing synthetic manual preview and truthful Finance product copy.
- RISK-013 verified keyboard investigation, evidence and suggested checks, browser-only notes and disposition, and reset on reload. Durable storage and further detection evaluation remain open.

Regular build passed. All 52 unit checks, 27 identity results with both browser audits enabled, and five public Worker checks passed. The Finance browser test covered 320, 768 and 1440px. The mobile focus target clears the sticky header. Axe reported zero violations in anonymous, desktop workspace and mobile investigation states after a footer contrast adjustment. Evidence lives in ignored `.data/finance-browser/` and `.data/finance-private-full-identity.log`. The private client bundle scan found neither the Finance fixture payee nor the server rule reason. Production hosting and broader accessibility review remain open.
