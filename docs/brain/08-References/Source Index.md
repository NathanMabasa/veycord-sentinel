# Source Index

## Owner SIEM feature reference (2026-12-12)

- [SentinelOne, “10 Best SIEM Monitoring Tools for 2026”](https://www.sentinelone.com/cybersecurity-101/data-and-ai/siem-monitoring-tools/) (updated 2026-01-16; accessed 2026-12-12): secondary vendor overview describing centralized collection, analytics/correlation, integrations, threat intelligence, and automated response. Used only as a capability checklist for owner-requested product direction. It is marketing content, not independent product evaluation, architecture evidence, or a claim that Veycord implements those features.

## Huntress commercial feature research (2026-10-28)

See [[../01-Research/Huntress and Commercial Product Roadmap]] and batch010. Public vendor claims are not independent validation.

- [Huntress platform](https://www.huntress.com/), [Managed SIEM](https://www.huntress.com/platform/siem), [Managed ITDR](https://www.huntress.com/platform/managed-itdr), [Managed EDR](https://www.huntress.com/platform/managed-edr), [Managed ISPM](https://www.huntress.com/platform/managed-ispm).
- [Microsoft Graph sign-in API](https://learn.microsoft.com/en-us/graph/api/signin-list?view=graph-rest-1.0), [Graph security API](https://learn.microsoft.com/en-us/graph/api/resources/security-api-overview?view=graph-rest-1.0): endpoint contracts/permissions, not approval of a Sentinel connector.
- [OpenTelemetry Collector](https://opentelemetry.io/docs/collector/): collector responsibilities and mixed component maturity; explicit Sentinel mapping still needed.
- [Sigma ecosystem](https://sigmahq.io/docs/guide/about.html): format, tools and collections are separate; import support and licenses require specific review.

Research checked 2026-10-23. Prefer primary sources. Verify again before publication because product versions and terms change.

## Product workflows and licensing

- [Splunk Enterprise overview: searches, reports, alerts, dashboards, Pivot](https://help.splunk.com/en/splunk-enterprise/get-started/overview/10.0/about-splunk-enterprise/about-splunk-enterprise)
- [Splunk free edition and trial limits](https://www.splunk.com/en_us/download.html)
- [Splunk getting started, tutorials and product tours](https://www.splunk.com/en_us/get-started.html)
- [OpenSearch Security Analytics concepts](https://docs.opensearch.org/latest/security-analytics/)
- [OpenSearch Security Analytics setup workflow](https://docs.opensearch.org/latest/security-analytics/sec-analytics-config/)
- [OpenSearch Security Analytics APIs](https://docs.opensearch.org/latest/security-analytics/api-tools/index/)
- [OpenSearch rule import and management](https://docs.opensearch.org/latest/security-analytics/usage/rules/)
- [OpenSearch SQL/PPL and query options](https://docs.opensearch.org/latest/search-plugins/)
- [OpenSearch Index State Management (retention/rollover)](https://docs.opensearch.org/latest/im-plugin/ism/index/)
- [OpenSearch audit logs](https://docs.opensearch.org/latest/security/audit-logs/index/)
- [OpenSearch multi-tenancy configuration](https://docs.opensearch.org/latest/security/multi-tenancy/multi-tenancy-config/)
- [OpenSearch production installation notes](https://docs.opensearch.org/latest/install-and-configure/install-opensearch/)
- [OpenSearch supported log types](https://docs.opensearch.org/latest/security-analytics/log-types-reference/index/)
- [OpenSearch license and project FAQ](https://opensearch.org/faq/)
- [Elastic Security detection rules](https://www.elastic.co/docs/solutions/security/detect-and-alert/manage-detection-rules)
- [Elastic subscription feature matrix](https://www.elastic.co/subscriptions)
- [Elastic public detection-rules repository license](https://github.com/elastic/detection-rules)

## Detection formats and rules

- [SigmaHQ rules repository and license](https://github.com/SigmaHQ/sigma)
- [Sigma specification repository](https://github.com/SigmaHQ/sigma-specification)
- [pySigma converter framework](https://github.com/SigmaHQ/pySigma)
- [OpenTelemetry Collector Contrib](https://github.com/open-telemetry/opentelemetry-collector-contrib)
- [OpenTelemetry Collector security guidance](https://opentelemetry.io/docs/security/)
- [OpenTelemetry log data model](https://opentelemetry.io/docs/specs/otel/logs/data-model/)
- [OCSF schema repository](https://github.com/ocsf/ocsf-schema)
- [OCSF schema concepts](https://github.com/ocsf/ocsf-docs/blob/main/overview/understanding-ocsf.md)
- [ClickHouse server repository and Apache-2.0 license](https://github.com/ClickHouse/ClickHouse)
- [ClickHouse columnar storage/index overview](https://clickhouse.com/resources/engineering/what-is-columnar-storage)
- [OpenSearch Security Analytics source repository and license](https://github.com/opensearch-project/security-analytics)
- [Wazuh architecture](https://documentation.wazuh.com/current/getting-started/architecture.html)
- [OpenSearch Sigma use and correlation overview](https://docs.opensearch.org/latest/security-analytics/)

## Application security and privacy

- [OWASP ASVS 5.0](https://asvs.owasp.org/)
- [OWASP Developer Guide: ASVS sections and levels](https://devguide.owasp.org/en/08-culture-process/04-asvs/)
- [OWASP ASVS 5.0 source and requirement JSON](https://github.com/OWASP/ASVS/)
- [NIST Secure Software Development Framework SP 800-218](https://csrc.nist.gov/pubs/sp/800/218/final)
- [OWASP Web Security Testing Guide: application logging review](https://wstg.org/latest/4-Web_Application_Security_Testing/02-Configuration_and_Deployment_Management/02-Application_Platform_Configuration/)
- [South African Protection of Personal Information Act, section 19 onward](https://www.treasury.gov.za/POPIA/POPI%20Act%204%20of%202013.pdf)

## Hosting options

- [Cloudflare Workers limits and request-size limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Queues pricing and retention](https://developers.cloudflare.com/queues/platform/pricing/)
- [Cloudflare R2 pricing and free allowances](https://developers.cloudflare.com/r2/pricing/)
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)
- [Cloudflare Regional Services](https://developers.cloudflare.com/data-localization/regional-services/)
- [Cloudflare region support for data localization](https://developers.cloudflare.com/data-localization/region-support/)
- [Cloudflare Customer Metadata Boundary](https://developers.cloudflare.com/data-localization/metadata-boundary/)
- [Render free services limitations](https://render.com/docs/free)
- [Railway plans and usage billing](https://docs.railway.com/pricing/plans)
- [Supabase free-plan limits and pausing](https://supabase.com/pricing)
- [Supabase free-project pausing behavior](https://supabase.com/docs/guides/platform/free-project-pausing)

## Implementation tooling

- [Cloudflare documented Hono + React + Vite Workers template](https://developers.cloudflare.com/workers/framework-guides/web-apps/more-web-frameworks/hono/)
- [Cloudflare React + Vite Workers guide](https://developers.cloudflare.com/workers/framework-guides/web-apps/react/)
- [Cloudflare Vite plugin](https://developers.cloudflare.com/workers/local-development/vite-plugin/)
- [Cloudflare Worker limits](https://developers.cloudflare.com/workers/platform/limits/)
- [Cloudflare Worker best practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/)
- [Cloudflare Next.js and vinext support status](https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/)
- [React + TypeScript documentation](https://react.dev/learn/typescript)
- [Cloudflare Wrangler CLI](https://github.com/cloudflare/workers-sdk/tree/main/packages/wrangler)
- [Cloudflare Workers SDK and local runtime tooling](https://github.com/cloudflare/workers-sdk)
- [Zod runtime schema validation](https://github.com/colinhacks/zod)
- [Playwright browser automation/testing docs](https://playwright.dev/docs/intro)
- [Open Policy Agent](https://github.com/open-policy-agent/opa)

## Visual design references

- [Refero Styles library](https://styles.refero.design/)
- [Refero dashboard design examples](https://styles.refero.design/examples/dashboard-ui-design)
- [Refero Doppler security-console reference](https://styles.refero.design/style/10654184-eb92-4b75-a7af-bd92bc6cdc5c)
- [Refero Dashlane security-product reference](https://styles.refero.design/style/722f32e7-8217-4808-843d-b454eea7320a)
- [Refero guidance for writing DESIGN.md](https://styles.refero.design/design-md/ai-readable-design-systems)

## Mature open-source products to study

- [Wazuh documentation and architecture](https://documentation.wazuh.com/current/getting-started/architecture.html)
- [Security Onion license notes](https://docs.securityonion.net/en/3/dev/license/)
- [OpenSearch Security Analytics repository](https://github.com/opensearch-project/security-analytics)
- [SigmaHQ main rule repository](https://github.com/SigmaHQ/sigma)
- [Elastic Security detection rules repository and license](https://github.com/elastic/detection-rules)

## Notes on evidence

- Product vendor docs describe their own features; they are strong sources for workflow, weaker for comparative superiority claims.
- Salary/job data was excluded from this product-design brain; this note focuses on product requirements and legal/technical source material.
- Source availability does not grant permission to copy rules, documentation, imagery, or code. Track licenses per artifact.

## Repository implementation evidence (2026-10-24)

These repository files document and implement the current local synthetic slice; they are implementation evidence, not external research or security assurance:

- [`docs/API-v1.md`](../../API-v1.md) — implemented read-only synthetic endpoint contract, limitations, and test command.
- [`server/app.ts`](../../../server/app.ts) — Hono Fetch-compatible synthetic API handlers and validation bounds.
- [`vite.config.ts`](../../../vite.config.ts) — mounts `/api/v1` on local Vite development and preview servers.
- [`src/data/demo.ts`](../../../src/data/demo.ts) and [`src/App.tsx`](../../../src/App.tsx) — synthetic fixture source, browser-local console workflow, and storage fallback behavior.
- [`docs/audit/brain-alignment.md`](../../audit/brain-alignment.md) — concise mapping from current implementation to product-brain requirements and remaining gaps.

The Hono app's Worker-compatible entry shape does not mean a Worker deployment exists. The local API has no auth, ingest, tenant isolation, server persistence, or customer telemetry.


## Design and secure development lifecycle (2026-10-23)
- [Refero design resources](https://styles.refero.design/ai-agents/design-resources)
- [Refero developer-tool design prompts](https://styles.refero.design/ai-agents/devtools-design-prompts)
- [Refero editorial style reference](https://styles.refero.design/style/3f296d6e-6a1c-45db-829b-afb078d49ab4)
- [Cisco Secure Development Lifecycle overview](https://www.cisco.com/c/en/us/products/collateral/servers-unified-computing/compute-security-hardening-guide-standalone-wp.html)
- [Cisco on continuous security assurance](https://blogs.cisco.com/security/always-on-assurance)
- [Cisco security, privacy, and trust approach](https://www.cisco.com/c/m/en_us/about/purpose/reporting-hub/responsible-innovation/spt.html)

## Batch 002 (checked 2026-10-24)

- [[../02-Architecture/Private Deployment Decision]] links current xneelo, Hetzner, Neon and Cloudflare prices and operating constraints.
- [[../03-Security/Vulnerability Response Manual]] links primary ASVS 5.0, OSV, GitHub advisories, official CISA KEV mirror and FIRST EPSS sources. External content remains untrusted.
- [[../03-Security/Detection Coverage]] links ATT&CK behavior references and states actual telemetry requirements.
- New runtime adapter `pg` and dev types `@types/pg` 8.23.1: MIT per installed metadata/npm; Node runtime, 5-connection cap. Dependency audit is a dated snapshot, not proof of safety. No third-party rule repository or marketplace skill was installed this batch.


## Batch003 operational and release sources (2026-10-24)

- PostgreSQL16 [pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html), [pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html), [advisory locking](https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS): archive scope, trusted-source restore and cross-process mutation serialization.
- [Node crypto](https://nodejs.org/api/crypto.html): authenticated encryption API; no claim of independent cryptographic assessment.
- [Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0): owner adopted project license; third-party rights remain separate.
- Official [checkout](https://github.com/actions/checkout), [setup-node](https://github.com/actions/setup-node), [setup-python](https://github.com/actions/setup-python): v6 tag SHAs resolved and pinned in CI. Local checks are distinct from GitHub-hosted verification.
- [GitHub repository API](https://docs.github.com/en/rest/repos/repos#enable-private-vulnerability-reporting-for-a-repository): private security reporting configuration; verify actual enablement before publishing a reporting link.


## Dashboard and assurance update (2026-10-25)

- [shadcn/ui documentation](https://ui.shadcn.com/docs), [official skill guide](https://ui.shadcn.com/docs/skills), [upstream SKILL.md](https://github.com/shadcn-ui/ui/blob/main/skills/shadcn/SKILL.md): researched component composition, typography, state and accessible primitives. The Tailwind-specific skill/CLI was not installed or executed against the native-CSS application.
- [Watermelon UI](https://ui.watermelon.sh/free/react-components): React/Tailwind/shadcn patterns and declared MIT catalog; references are not blanket approval to run arbitrary registry scripts. No template/registry source imported in this pass.
- [Cisco CSDL/hardening](https://www.cisco.com/c/en/us/products/collateral/servers-unified-computing/compute-security-hardening-guide-standalone-wp.html) and [industrial certification scope](https://www.cisco.com/c/en/us/products/collateral/security/isaiec-62443-3-3-wp.html): public practices and Cisco's own scoped certification; not transferred to Sentinel.
- [CodeQL setup](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/configure-code-scanning/configuring-advanced-setup-for-code-scanning), [official action source](https://github.com/github/codeql-action): static analysis for public source; actual scan/alerts tracked in assurance ledger.

## Public web and error monitoring update (2026-10-28)

The synthetic API is now publicly deployed in a database-free Worker, separate from the private Node/PostgreSQL gateway. See batch007 for exact publication evidence; earlier statements about only a local synthetic API are historical.

[[../03-Security/Application Error Monitoring]] records official Sentry React, data collection/scrubbing, Cloudflare and GitHub-integration sources. No Sentry SDK/project/reporting is active. The selected SDK's actual version/license/runtime/advisories must be reviewed before adoption. GitHub integration has write permissions and is optional, so do not present it as a read-only requirement for error ingestion.

## Identity selection (2026-10-29)

[[../02-Architecture/Identity Provider Decision]] records current Neon supported plugins/roadmap, Better Auth Hono/PostgreSQL/2FA/session/security documentation and Keycloak deployment/OIDC sources. Package/license/engine/advisory evidence is in docs/audit/identity-selection-dependencies.json. Better Auth1.7.14 was installed only in ignored isolated selection state with scripts disabled; the application package/lockfile and active identity are unchanged. No runtime or MFA verification is implied.

## South African pilot threat briefing research (checked 2026-12-12)

- [Information Regulator of South Africa media statement, 9 Dec 2026](https://inforegulator.org.za/wp-content/uploads/2026/12/FINAL-MEDIA-STATEMENT-SPIKE-IN-DATA-BREACHES-09-DEC-2026.pdf): primary regulator statement on reported breach trends and safeguards; a regulator statement, not Veycord incident data.
- [CERT-EU Security Advisory 2026-024, 9 Dec 2026](https://www.cert.europa.eu/publications/security-advisories/2026-024/): technical advisory on IIS, .NET Framework, and HTTP.sys vulnerabilities; contains version-specific scope and mitigations.
- [Associated Press reporting on the Transnet Port Terminals cyberattack, 7 Dec 2026](https://apnews.com/article/south-africa-transnet-port-terminal-cyberattack-8644ef394b3d377544347d763edb3111): secondary reporting; quotes Transnet’s then-current statements, including that there was no initial evidence of compromised data. Incident status may have changed since publication.
- [South African CSIRT](https://csirt.org.za/) and [CISA Known Exploited Vulnerabilities catalogue](https://www.cisa.gov/known-exploited-vulnerabilities-catalog): ongoing source directories linked from the pilot page; publisher pages control their own update cadence.

These references support an editorial pilot only. Do not imply the links are a machine-updated feed, that Veycord validates publisher claims, or that a reported threat affects a given workspace without tenant-specific evidence.
