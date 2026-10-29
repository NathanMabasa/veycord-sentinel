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
