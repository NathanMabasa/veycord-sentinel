# Project03 — Sentinel Risk / Veycord Financials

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
