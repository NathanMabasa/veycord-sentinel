# Web application detection roadmap

**Status:** A first OSV-Scanner-to-KEV slice is implemented in the working tree. It has not yet been built, verified, deployed, or checked against a live feed in this turn. The four runtime detections remain backlog work. See [OSV integration](../OSV-SCANNER-INTEGRATION.md) and [collector contracts](../COLLECTORS.md).

## 1. P1 — Match scanner vulnerability inventory to CISA KEV

**Ticket:** SEN-1006-B · build this first among the proposed additions.  
**User outcome:** “This dependency issue has a CVE that CISA lists as known exploited. Check whether this package and version are actually present, then follow the scanner/vendor remediation guidance.”

### Correct data boundary

- A supported software scanner supplies the vulnerability observation and package applicability: scanner, scan time, asset/project, package identifier, installed version, CVE, scanner severity, and fixed version/advisory when available.
- Veycord compares the scanner's canonical CVE ID to a validated snapshot of the official CISA KEV catalog. **Do not trust a producer-supplied `kevListed` boolean.** Do not infer affected package versions from CISA's vendor/product text.
- Keep scanner provenance and KEV provenance separate. Store catalog version/release and Veycord retrieval time with the match. Preserve the original scanner severity; KEV membership is an exploitation signal, not a replacement CVSS score.
- In the UI, say **“CISA lists this CVE in its known-exploited catalog”** and show the CVE, package/version, scanner, catalog date, source link, and the scanner/vendor's fix guidance.
- A non-match means **“Not listed in the catalog snapshot checked at [time]”**. It does not mean safe, unexploited, or unaffected. A stale/unavailable catalog yields **“Exploit status unknown”**, never a negative result.
- CISA's `dueDate` is not a South African compliance deadline. Do not turn it into a POPIA/GDPR or college deadline.
- Treat all imported text as data: schema/size bounds, plain text rendering, no execution, no fetched advisory URLs from records, and no raw dependency inventory in logs.

### First implementation slice

`POST /api/collector/v1/osv-scans` accepts a bounded wrapper containing the OSV-Scanner JSON report, application label, scan UUID/time and scanner version. The key must be source-bound to `osv-scanner`. The Node service validates and normalizes the report, refreshes the official CISA feed into a bounded process-local snapshot, creates source events and VC-007 findings, then stores them through existing tenant-scoped event storage. The report path and unrelated advisory fields are discarded. See [OSV-Scanner integration](../OSV-SCANNER-INTEGRATION.md).

This slice still needs a local build and synthetic exact-match/non-match, malformed-feed, stale-feed, authentication, retry/idempotency, workspace-isolation, retention, and UI review before deployment. Catalog freshness is process-local. The last valid snapshot is lost on restart, and status remains unknown until the next valid fetch.

The adapter uses **OSV-Scanner v2 JSON output** from a scan run on the customer's side (`osv-scanner scan --format json ...`). Its documented JSON includes package name, version and ecosystem, plus vulnerability IDs and aliases, which permits CVE matching without sending source code. This does not mean OSV-Scanner covers every ecosystem or advisory. See the [JSON output docs](https://google.github.io/osv-scanner/output/) and [usage docs](https://google.github.io/osv-scanner/usage/).

### Acceptance criteria

1. A reproducible synthetic package report with an exact catalog CVE match produces one idempotent finding; a nearby non-match does not.
2. Catalog refresh validates top-level metadata, CVE IDs, dates, count, duplicates, and bounded strings; a failed or malformed update leaves the prior catalog intact.
3. The matcher uses canonical exact CVE IDs; package/version applicability remains the scanner's assertion and is shown with its provenance.
4. Feed version, release/retrieval time, and match basis are preserved with the finding. Historical findings do not silently change after a catalog refresh.
5. Catalog freshness is visible. Stale and unavailable states remain unknown, not clear.
6. Tenant/role checks cover upload/ingest, findings, cases, retention and deletion. Scanner secrets and machine-absolute paths are absent from logs.
7. UI provides a plain-English explanation, evidence, benign/context checks, and remediation reference; it never auto-patches or claims compliance.

### Upstream reference

CISA publishes a JSON catalog and schema. The current schema defines catalog-level `catalogVersion`, `dateReleased`, and `count`, plus per-CVE fields such as `cveID`, `dateAdded`, `shortDescription`, and `requiredAction`. The catalog identifies exploited CVEs; it is not a package-version applicability database. Sources: [CISA KEV catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog), [official JSON feed](https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json), [CISA-maintained feed schema mirror](https://github.com/cisagov/kev-data/blob/develop/known_exploited_vulnerabilities_schema.json).

## 2. P1 — Unexpected web-server child process

**Ticket:** SEN-1003-D. Detect a web server spawning a process outside a reviewed baseline, using process ancestry telemetry from a supported host source. Require process image, parent image, host, timestamp, and source provenance. Explain that a shell/tool launched by a web worker may be suspicious but can also be a deployment or maintenance action. Requires a maintained process-telemetry adapter, benign/attack fixtures, and bounded baseline/tuning; no response action.

## 3. P1 — Unusual access to application secrets

**Ticket:** SEN-1003-E. Detect access to configured secret-bearing paths or secret-store operations from an unexpected actor/process using file-audit or cloud-secret audit events. Capture access metadata only; never collect secret contents, values, environment dumps, or request tokens. Require an explicit protected-resource classification and source-side audit coverage. Unknown/missing audit data is not a clean result.

## 4. P2 — Unexpected development-server exposure

**Ticket:** SEN-1003-F. Compare source-reported service/listener state with an owner-approved exposure policy for a web app. A development server reachable from an unintended interface or network can expose debug routes or source maps, but observed exposure alone does not prove internet reachability. Requires asset/service inventory and trustworthy network/interface context; avoid unapproved scanning or external probing.

## 5. P2 — Unusual administrative API activity

**Ticket:** SEN-1003-G. Detect unusual privileged API actions, denied administrative attempts, or bursts against sensitive routes from application audit records. Require normalized actor, route template (not arbitrary full URL), action, result, timestamp, and application/source identity. Never ingest bearer tokens, cookies, request bodies, or secret query values. Baseline/correlation and false-positive review are required before activation.

## Dependencies and order

1. Select one vulnerability scanner export and version the source contract.
2. Add validated KEV catalog refresh/storage and observable freshness.
3. Implement exact-CVE correlation, durable findings, and the plain-English review surface.
4. Prove tenant/data lifecycle controls and synthetic end-to-end behavior before connecting real inventories.
5. Then implement process/file/service/admin telemetry contracts before enabling the four runtime detections.

These features do not replace the existing product gates for source onboarding, identity, tenant isolation, privacy, retention/deletion, off-server recovery, and scoped security review. Keep the public demo synthetic and label any KEV sample as a catalog example with an “as-of” date.
