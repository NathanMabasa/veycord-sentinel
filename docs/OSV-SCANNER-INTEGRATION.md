# CISA KEV correlation for OSV-Scanner v2

Veycord compares CVE IDs in scanner observations with the official CISA catalog. A match creates a high-priority finding while preserving the scanner's package, version, advisory, and reported severity. The matching rule does not infer package-version applicability from the catalog.

## Send a scan

1. In the private workspace, issue a collector credential with source `osv-scanner`.
2. Run OSV-Scanner v2 on a project you are authorized to scan. Export JSON using the scanner's documented `--format json` option. [OSV-Scanner output documentation](https://google.github.io/osv-scanner/output/)
3. Set `VEYCORD_SENTINEL_ORIGIN` and `OSV_SCANNER_VERSION`. Supply `VEYCORD_SENTINEL_TOKEN` through your secret manager or a private terminal environment. From the checkout, run `node scripts/send-osv-report.mjs report.json sample-app`. Use the same `VEYCORD_SCAN_ID` and `VEYCORD_SCANNED_AT` on retries.

The sender strips source paths and advisory content before upload. The private endpoint `POST /api/collector/v1/osv-scans` requires the source-bound Bearer credential and accepts up to 256 KiB of uncompressed JSON and 100 canonical observations per scan. The request has `application`, `scanId` (UUID), `scannedAt` (RFC 3339), `scannerVersion` (OSV-Scanner v2), and `report` fields. Inventory observations use the existing workspace event store and retention controls. Keep oversized reports in bounded submissions with stable IDs for each part.

Veycord fetches the official HTTPS feed without forwarding any workspace data. It refreshes in memory every six hours, limits download size and duration, and keeps the prior validated snapshot after a bad update. Reports store catalog provenance with observations. A catalog more than seven days old or an unavailable feed yields unknown status. An exact match generates a finding. Other observations retain status in Events without generating a KEV finding. Historical observations are preserved as recorded. A fresh scan is required to re-evaluate an old observation. [CISA KEV catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog)
