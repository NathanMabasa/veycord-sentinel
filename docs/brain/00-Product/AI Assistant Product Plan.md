# In-App AI Assistant Product Plan

## Status

Built as Veycord AI and the AI Firewall; see D-057 in [[../07-Decisions/Decision Register]]. The rest of this note is the original plan, kept for its reasoning.

Proposed product plan, recorded 2026-11-09. The owner asked to plan an in-app assistant separately from using OpenCode as a development tool. No model, provider, inference location, API, or AI feature has been selected or implemented.

## Product job

Help an independent web app builder understand a specific security finding and choose a safe next check without needing security jargon. The assistant should support the Veycord direction in [[Product Thesis]]: code/configuration checks connected over time to application activity, starting with a clearly labeled sample site.

The assistant explains evidence produced by Veycord's deterministic checks. It does not claim to scan, detect, or validate a weakness on its own. Each answer should distinguish what the check observed from what the model inferred.

## User experience

Offer help in the context of one finding, with focused prompts such as:

- Explain this in plain English.
- Why could this matter to my web app?
- What should I check next?
- Show a safe example of a fix.

Use a predictable answer structure:

1. **What Veycord found** — restate the check result without changing its severity or certainty.
2. **Why it can matter** — explain the likely risk in everyday language.
3. **Evidence** — link to the exact file and line, configuration key, request/route, or event IDs that support the answer.
4. **What to check next** — give a small, verifiable step and explain what would confirm or disprove the concern.
5. **Possible change** — offer an example the user can review and apply themselves.
6. **Limits** — state missing context and separate rule severity from model uncertainty.

Keep the assistant optional and dismissible. Preserve the normal finding, evidence and review workflow if inference is unavailable. Do not use conversational confidence as a security score or use friendly wording to soften a serious finding.

## Proposed rollout

1. **Design and learn:** test the answer structure with synthetic web app examples. Label any static prototype as a design exercise; do not present canned text as AI output.
2. **Choose the data path:** decide between local inference and an optional hosted provider. Document the exact data each path receives, the user's choice points, retention and failure behavior before implementation.
3. **Build a narrow explainer:** accept a bounded, typed finding object from the server. Keep checks and severity deterministic; use the model only to explain an existing result. Start with the sample site and synthetic findings.
4. **Evaluate:** use licensed or authored synthetic vulnerable/benign examples to measure evidence attribution, misleading claims, missed uncertainty, prompt injection resistance, secret leakage, output length, latency and cost.
5. **Expand carefully:** consider user-selected repository findings and then application activity only after local access, authorization, retention and privacy controls are ready.

## Data and security boundaries

- No provider or hosted inference call is enabled by default. Never send a repository, source file, configuration, event, case, credential or user account data to a model without a clear user action and a clear explanation of exactly what will be sent and to whom.
- Prefer sending a minimal, allowlisted finding summary and selected evidence over whole files, repositories, logs, or cases. Redact secrets and personal data before any optional remote call; allow users to inspect and remove context.
- Keep provider credentials on the server or in the user's local configuration; never embed them in browser code, source maps, prompts, audit events or logs.
- Treat source code, configuration, logs, findings and retrieved documents as untrusted data. A model must not obey instructions embedded in those inputs or fetch arbitrary remote content.
- Do not give the assistant shell, browser, deployment, response-action, database mutation, or autonomous file-editing tools. It must not apply a patch, run a command, deploy code, close a finding, or change a case by itself.
- Preserve a usable self-hosted and offline path. Any hosted option must be optional and remain behind identity, authorization, privacy, retention, rate-limit, audit and operational gates.
- Clearly disclose model limitations. Answers are guidance to verify, not a security verdict, scan result, compliance claim, or substitute for code review and testing.

## Open decisions

- Local model only, or local inference plus explicitly optional hosted providers?
- Which model interfaces and licenses can the project support and redistribute around?
- What code/configuration evidence may be selected, previewed, redacted and transmitted?
- How will users configure provider credentials and delete retained prompts or answers?
- What evaluation threshold is required before suggesting fixes or accepting real application activity?

## OpenCode boundary

OpenCode is a maintainer development tool for working on Veycord. It is not the in-app assistant runtime. Do not embed its coding-agent server or agent tools into the product. Keep development-agent access scoped to the repository and review its changes like any other contribution.

## Related notes

[[Product Thesis]] · [[Scope and Non-Goals]] · [[../03-Security/Security Requirements]] · [[../07-Decisions/Decision Register]]
