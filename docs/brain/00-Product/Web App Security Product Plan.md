# Veycord web app security product plan

**Status:** Owner-directed product plan; local prototype and first rule-quality gate implemented. Broader project analysis, fix workflow, runtime correlation, and AI remain future gates.
**Audience:** Independent builders and small teams, including people building sites with AI coding tools.

Before connecting a deployment to server infrastructure or real telemetry, follow [[Pre-Server Readiness Checklist]].

## Product promise

Help a web app builder understand what to check, why it may matter, where to look, and how to verify a change—in plain English, with evidence and limits visible.

Veycord should win on clarity, local-first trust, and a useful fix-and-verify loop rather than attempting to match the feature breadth of established AppSec suites. The current SIEM workspace remains a separate path for runtime event review; its synthetic computer/network examples are never represented as findings from the sample web app.

## Product principles

1. **Evidence first:** deterministic checks identify concrete patterns and locations. A pattern match is not automatically a confirmed vulnerability.
2. **Plain English by default:** explain consequence and next step before acronyms; keep technical context available.
3. **Local-first:** project source stays on the user's device in the first checks. No upload, external inference, or source persistence.
4. **Useful without AI:** the same check, evidence, and review workflow works offline and without an assistant.
5. **Show limits:** name checked file types, supported patterns, skipped content, and what the tool cannot determine.
6. **Human decides:** no automatic code edits, deployment, account changes, or security response actions.
7. **Build narrow and measure:** expand coverage from synthetic and authorized examples only after false-positive and false-negative review.

## Product paths

- **Practice:** learn with the clearly synthetic sample shop and authored source examples.
- **Check a project (prototype):** select a bounded set of supported text source files for in-browser pattern checks. No directory traversal, server upload, crawling, or persistence.
- **Review activity:** optionally use the separate private Sentinel workspace or WordPress connector for supported runtime events. This is not connected to the sample shop.
- **Review a URL:** the private workspace can inspect a pasted HTTP(S) address locally for a short list of structural signals. It never requests, crawls, or resolves the destination; it does not assess the deployed website.

## First prototype: local source pattern review

### Supported input

- User-selected .js, .jsx, .ts, .tsx, .html, .vue, .svelte, and .php files.
- At most 25 files, 256 KiB per file, and 2 MiB total. Reject the whole selection when bounds are exceeded; explain the limit.
- Read only in the current browser session; no source text in application state, browser storage, URL, logs, API requests, or model prompts. Clear the file input after processing and retain only minimized result metadata.
- No archives, .env files, binary files, dependency directories, or arbitrary project upload.

### Initial checks

1. Secret-like VITE_ variable references. Report the variable name/location only and never render its assigned value. Explain that Vite-prefixed variables are placed in client bundles and ask the user to confirm whether the value is public.
2. URL-derived input and an HTML insertion sink on the same source line. Mark as review-needed, not confirmed XSS; explain the limited same-line pattern and recommend safe text rendering or context-appropriate sanitization after tracing data flow.
3. Database lookup by request parameter ID with no ownership term visible on that source line. Mark as a review prompt only; authorization may be enforced in middleware or another layer, so inspect the complete route and record-level access check.

Results contain rule ID, basename, line number, finding title, reason to review, next step, and confidence/coverage limitation. Do not calculate a security score. A no-match outcome explicitly says these focused checks do not establish that a project is secure.

### Acceptance for this slice

- The sample run produces reproducible results from authored synthetic source text and is labeled as sample code.
- A user can select supported files, see clear bounds and local-processing disclosure, and inspect minimized findings.
- Unsupported or oversized selections fail with a useful message and no partial misleading “clean” result.
- Result evidence never includes arbitrary source lines or matched secret values.
- Keyboard, screen-reader status, narrow-screen layout, and file-input behavior are usable.
- No network request, backend storage, browser persistence, AI call, automatic patch, or telemetry collection is added by the project source checker. The separate workspace URL review is limited to parsing address structure and does not scan a website.

### Milestone 1 — rule quality and catalog (2026-11-30)

Implemented:

- Stable VY-WEB-001 through VY-WEB-003 rule IDs, authored descriptions, official Vite/OWASP source links, and explicit per-rule limitations. No third-party rule text or runtime scanner dependency was imported.
- Focused positive, negative, edge, output-minimization, sample-consistency, and file-bound tests in `tests/project-checks.test.ts`.
- File-count limits are checked before copying the browser FileList into an array. Individual and aggregate byte bounds are checked before reading file text.
- The result UI links to the basis for each review prompt and continues to omit source lines and matched values.

Verification evidence: `npm run test:unit` passed 61 tests and `npm run build` completed successfully. The browser sample run displayed three authored review prompts. This evidence does not establish comprehensive rule accuracy or security coverage.

Known rule boundaries:

- VY-WEB-001 requires an explicit `import.meta.env.VITE_` reference with a secret-like variable name. It does not inspect `.env` files or discover arbitrary credential literals; it reports the variable name only.
- VY-WEB-002 matches URL input and an HTML sink on the same non-comment source line. It does not trace data flow; strings and inline comments can still cause false positives, and multi-line flows can be missed.
- VY-WEB-003 recognizes a small set of direct `findById`/`findOne`/`findUnique` lookups using `req` or `request` parameters. A same-line ownership term suppresses the prompt; checks elsewhere are not inferred. Other ORM/query forms are out of scope.
- `.php`, `.vue`, `.svelte`, and `.html` are accepted as text input, but only source lines matching the narrow patterns produce results. Framework and language semantics are not parsed.
- A no-match result is not a security verdict. Users should not treat these checks as sufficient for deployment review.

## Delivery sequence

### 0. Local prototype (now)

Build the sample-backed source pattern review and record its data boundary and limitations. This proves the interaction, not comprehensive scanning.

### 1. Rule quality and check catalog

Author positive, negative, and edge fixtures per rule; track false-positive cases and rule provenance. Add framework-specific checks only where rules can be explained and tested. Consider AST parsing only after support and dependency/license review.

### 2. Deeper local project review

Start with bounded selection of `package.json` and Vite config files for dependency declarations, install hooks, public source maps, and development-server binding. Directory selection and traversal remain deferred until ignore rules and traversal bounds are designed.

### Milestone 2 — manifest and Vite configuration prompts (2026-11-30)

Implemented:

- Added bounded `package.json` and JSON support. The manifest review notes wildcard/latest/direct-source dependency declarations and selected install lifecycle scripts without displaying dependency values or script commands.
- Added narrow Vite config prompts for literal `build.sourcemap: true` and same-line `server.host` values of `true` or `0.0.0.0`.
- Each prompt has a stable rule ID, official source link, plain-language next step, and limitation. These are review prompts, not vulnerability or package reputation verdicts.
- The file picker remains capped at 25 files, 256 KiB per file, and 2 MiB total; selected text is read locally in the browser.

Known limits: package JSON must parse; dependency, lifecycle, and Vite settings are recognized with narrow literal checks. Lockfile integrity, package vulnerabilities, build output, source-map deployment, effective network reachability, directory traversal, and other config formats are not checked.

### 3. Fix and verify loop

For one rule at a time, offer a reviewed change example, a user-controlled recheck, and a disposition (fixed, accepted, or still checking). Do not auto-edit or silently close results.

### 4. Runtime connection

Connect reviewed app security events through the existing private collector and WordPress adapter. Correlate only with explicit source identity, server authorization, bounded retention, and audit evidence. Keep private workspace/hosted tenancy gates in force.

### 5. Optional AI explainer

Built as described in D-057 of the [[../07-Decisions/Decision Register|Decision Register]]. AI may explain a minimized deterministic finding after a clear opt-in; it cannot determine severity, invent evidence, execute tools, edit files, or transmit source implicitly.

## Security and release gates

- Threat model local file selection, untrusted source contents, memory/resource exhaustion, result injection, secret exposure, and false confidence.
- Enforce file count/size/extension bounds before reading. Never execute source, archives, build scripts, or package lifecycle hooks.
- Keep source and findings in memory only for the session; clear file references when resetting or rescanning.
- Maintain authored/compatible rule provenance. Review licenses for any imported rules, fixtures, parsers, and dependencies.
- Verify with synthetic positive/negative fixtures, privacy/network inspection, keyboard and screen-reader review, and memory/size boundary checks before calling the prototype dependable.
- No general security or production-readiness claim. No hosted real telemetry until the existing identity, tenant isolation, privacy, retention, cost, operations, and independent review gates are met.

## References

- Product intent and identity: [[Product Thesis]], [[Personas and Jobs]], [[Scope and Non-Goals]].
- Existing runtime activity path and gates: [[../09-Engineering/Build Map and Traceability]], [[../02-Architecture/Web Hosting Strategy]], [[../03-Security/Security Requirements]].
- AI boundary: D-057 in the [[../07-Decisions/Decision Register|Decision Register]].
- Vite documents that VITE_ variables are exposed in client bundles: https://vite.dev/guide/env-and-mode.
- OWASP DOM-based XSS and frontend guidance: https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html and https://cheatsheetseries.owasp.org/cheatsheets/Web_Frontend_Security_Cheat_Sheet.html.
- OWASP Top 10:2025 highlights broken access control as A01: https://top10.owasp.org/2025/0x00_2025-Introduction/.
- Competitor scan is a dated snapshot, not a product guarantee: GitHub code scanning https://docs.github.com/en/code-security/getting-started/github-security-features, Snyk https://snyk.io/platform/, Semgrep https://semgrep.dev/products/semgrep-appsec-platform/.

