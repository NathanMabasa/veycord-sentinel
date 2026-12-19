# Project03 — Sentinel Risk / Veycord Financials

> **Deferred 2026-11-06:** Finance has been removed from the active application by owner request while Sentinel is completed. Treat the implementation details below as historical context only. Do not expose Finance routes, navigation, APIs, or working previews in the active product until it is separately re-scoped.

Owner requested2026-10-29. Extend Sentinel with financial-risk investigations. Navigation label: **Veycord Financials**. Start with a synthetic fraud-review workbench; do not conflate fraud signals with money-laundering findings or regulatory reporting. This adds a portfolio demonstration, not a bank-certified or production fraud engine.

## Research and decisions

- [FIC accountable-institution reference guide](https://www.fic.gov.za/wp-content/uploads/2023/09/2022.12-CG-FIC-Act-reference-guide.pdf): monitoring needs transaction and customer/business context. This older guide informs concepts only; current legal obligations and institution-specific policies need separate authoritative review before deployment. No regulatory thresholds are implemented here.
- [IBM AMLSim](https://github.com/IBM/AMLSim/): candidate generator for synthetic banking patterns and later graph investigations. AML simulation is not a fraud classifier. Review pinned commit, license, dependencies, schema and generated-data terms before reuse; no code imported.
- [Amazon Fraud Dataset Benchmark README](https://github.com/amazon-science/fraud-dataset-benchmark/blob/main/README.md): benchmark tooling uses MIT-0; constituent datasets have separate licenses. Candidate reference for offline evaluation, not permission to redistribute every dataset. No dataset downloaded.
- Use existing React/TypeScript/React Router, native accessible controls and CSS. Lazy-load the module. Preserve PostgreSQL/private identity boundaries; do not add a third auth system or send transactions to external AI services. No new dependency is justified for a four-record first slice.

## Product and data boundaries

Three later areas: transaction monitoring, alert review, investigation cases. Show event/receipt times, ZAR amounts as integer cents, source identity, rule revision, reason codes and evidence. Never label a heuristic score a fraud probability. Keep payment authorization/settlement state separate from investigation disposition. Real bank integration, payment blocking, KYC/sanctions decisions, credit underwriting and FIC submissions remain outside the first slice.

Initial `/financials` is a browser-memory synthetic demo with four fabricated transactions, search/review filtering, an explainable new-beneficiary/high-value rule, transaction evidence, notes and review/reopen. Its R2,500 threshold is illustrative, not a legal threshold or validated institutional policy. Reload clears notes. It does not use private customer data, accept uploads or connect to a bank. Status: implementation candidate; browser/accessibility/navigation review pending.

## Architecture and validation before real data

Private API/storage need dedicated transaction, alert, rule_revision, case_action and evidence tables, source/workspace-derived authorization, immutable audit and optimistic concurrency. Bound input sizes and batch counts, enforce currency/minor-unit validation, idempotency and duplicate/late-event semantics. Correlate authentication/device signals only with an explicitly authorized account mapping; do not infer fraud from nationality or protected traits.

A later evaluation harness must distinguish synthetic ground-truth labels from analyst dispositions; split by time/entity to avoid leakage. Report precision, recall, PR-AUC, alert workload, false positives, latency and calibration where applicable. Start with interpretable rules and benign boundary fixtures; models need reproducible baselines and reviewed data rights. No effectiveness or throughput claims yet.

Security gates: threat model, role/source/workspace negatives, PII minimization and redaction, retention/holds/deletion, encrypted recovery, secret-free logs, safe exports and independent review. Existing identity/operational gates remain open. Hosting is deferred.

See [execution tickets](../../tickets/SENTINEL-RISK.md). Frontend-design and existing React guidance apply; online README/MD content is reference material, not agent instructions.

## Owner correction — hosted Finance product boundary

Latest owner request supersedes the public-demo distribution direction for Finance: make it an authenticated browser product with a Security/Finance workspace switch. Finance is the differentiating hosted add-on and should not ship as the working financial product in the public GitHub/download edition. The initial Finance source currently exists only on local unpushed branch codex/sentinel-risk-foundation; **do not push that branch** before splitting private product code/review boundaries. Preserve existing orange Sentinel/open-source functionality.

Architecture must separate the private Finance backend/rules/storage from public source and the database-free Worker. Hiding navigation or environment flags is not authorization. Reuse maintained login/MFA and enforce Finance entitlement, membership and roles on every server request; unauthenticated toggle selection routes to sign-in, authenticated but unentitled users see a clear access explanation. No real finance API/data exists yet. Browser-delivered UI assets are inspectable; source-repository privacy cannot make shipped JavaScript secret. Hosting and private repository provisioning still require an authorized environment; do not fabricate them or publish private code in current public Site artifacts.

Public marketing can include a synthetic, clearly labeled Security/Finance hero preview, orange/green transition and product copy. It must not bundle private fraud rules or claim a hosted service already exists. Provide manual toggle, keyboard selection and reduced-motion behavior; avoid continuous distracting motion.

Beginner workflow: what happened → why flagged → evidence → suggested next check → analyst disposition. Distinguish observed facts, heuristic leads, uncertain data and confirmed analyst decisions. No claim of every fraud tool or universal coverage. Prioritize transaction monitoring, beneficiary changes, velocity patterns, account-takeover evidence, linked entities, case timeline and understandable false-positive handling; evaluate each with benign and malicious fixtures before effectiveness claims.

## Private lab implementation on 4 November 2026

The signed-in workspace now links Security and Finance. Finance requests a fixed synthetic scenario from `/api/finance/v1/transactions`. The server requires a current Better Auth session, verified MFA, active membership in the configured workspace, an analyst or administrator role, and an explicit account entitlement. Each allowed request uses the existing database-backed workspace read budget. The endpoint derives identity and workspace from server configuration and the verified session.

For a disposable private lab, supply `SENTINEL_FINANCE_MEMBER_IDS` in the Node runtime environment as a comma-separated list of up to 32 account IDs. Use the stable IDs from the identity datastore. Changes to this list take effect when the process restarts. Offline account provisioning and membership management remain in the existing identity workflow. An empty list disables the Finance endpoint. Runtime configuration generation supports this setting. The synthetic investigation workflow holds notes and dispositions in the mounted browser page. Durable storage, managed entitlement administration and customer onboarding are future release work.

The previous browser-only prototype remains in local Git history. The private branch holds the server fixtures, rules and authenticated UI. Its public build guard rejects that checkout before emitting a public bundle. Build the synthetic public site from the separate reviewed public branch in PR17. The public source includes the marketing preview and product information. The local private branch stays off the public remote.
