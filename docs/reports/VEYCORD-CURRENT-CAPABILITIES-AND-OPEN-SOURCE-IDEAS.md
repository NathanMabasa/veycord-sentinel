# Veycord Sentinel: current capabilities and open-source ideas

**Product and design briefing · 14 December 2026**

This report distinguishes implemented behavior in the current Veycord source from features that other security platforms provide and that Veycord could consider. It is a product/design review, not a penetration test, release approval, or compliance assessment. Open-source examples below are workflow references; they are not confirmation that Veycord has those capabilities.

## Product direction

Veycord should help web app builders understand what to check and what to do next, in plain English. Lead with a sample project and local checks. Offer runtime monitoring as a separate, optional path for users who connect an application or WordPress site to a private Sentinel workspace.

**Suggested journey:** Learn from TinyCart → check selected project files locally → review evidence and limitations → optionally connect a source → review received events and findings → keep a case note.

## What the current application does

| Area | Current capability | Clear limit to show users |
|---|---|---|
| Public learning demo | Browser demo with a TinyCart sample shop, practical security guide, and synthetic activity examples. | TinyCart is not scanned or monitored. The example event feed is separate synthetic data. |
| Local project checks | User-selected supported files are checked in the browser against a small authored set of patterns. Results show minimized location/evidence metadata and guidance. | Narrow prototype, not a full scanner, dependency audit, code review, or security verdict. Source is not uploaded by this checker. |
| Private monitoring workspace | Private Node/PostgreSQL app supports workspace-scoped events, findings, basic cases, source-key management, activity summaries, and administrative operations. | Trial deployment and signup settings must be verified on the target before inviting users. Hosted multi-tenant service is not approved by local feature evidence. |
| Event collection | Bounded HTTP collector accepts selected event batches using source-bound credentials. A lightweight WordPress plugin can keep bounded local activity and optionally send selected events when enabled. | Connector alpha. No maintained connector catalog, end-to-end delivery guarantee, or source heartbeat. |
| Detection and investigation | Six experimental single-event rules, evidence-backed finding guidance, event search, cases with notes/status, and bounded source activity. | Rules are experimental; multi-event correlation, rule scheduling/editor, alert notifications, and advanced investigation timeline are not shipped. |
| URL review | Parses a pasted address locally for limited structural signals. | Does not request, crawl, resolve, or assess the destination site. |
| Account access | Private identity code has password/MFA, workspace roles, tenant membership checks, and confirmation/recovery flows behind installation settings. | The running service’s current configuration and email delivery must be verified; this does not establish public signup readiness. |
| AI | No in-app AI feature is implemented. | Keep AI optional and evidence-bound; do not imply it finds issues or fixes code on its own. |

## Useful patterns from open-source SIEMs

### 1. Make setup a guided sequence

OpenSearch Security Analytics guides administrators from log availability and detector setup to findings, alerts, and rule tuning. Adapt the sequence into a beginner-oriented source wizard: choose an integration, explain exactly which fields it sends, create a source credential, send a synthetic check, and show whether Veycord received it.

### 2. Keep event, finding, alert, and case distinct

OpenSearch distinguishes a rule match (“finding”) from an alert condition. Graylog distinguishes an event definition, a recorded event, an alert notification, and investigation work. Veycord should preserve that vocabulary in plain English: **event = something recorded; finding = a rule matched; alert = someone should review it; case = work being tracked.**

### 3. Build visible source health

Wazuh highlights connected/disconnected agents and alert severity. Adapt the operational idea, but only report measurements Veycord actually collects. A future source page should show last event received, delivery lag, parse failures, credential state, and a clear unknown state when heartbeat data is unavailable. The current recent-event count is not proof a connector is healthy.

### 4. Test rules before enabling them

Wazuh provides a ruleset test tool; OpenSearch supports detection-rule inspection and Sigma import. A Veycord rule workbench should let an operator run a rule against synthetic or explicitly selected sample events and inspect matching evidence, missed cases, and false-positive examples before enabling it. Start with Veycord-authored rules and tests; consider Sigma import only after mapping, execution safety, and per-rule license/provenance are handled.

### 5. Connect evidence into an investigation

OpenSearch correlates findings across log types; Graylog supports scheduled and event-correlation definitions and replay of a triggering search. Veycord could later connect related findings/events into a case timeline with timestamps, source, rule version, and the reason records were grouped. Correlation should be deterministic and explainable before AI summaries are added.

### 6. Make the overview an action surface

OpenSearch's Security Analytics overview shows recent alerts/findings and detector status. Adapt the hierarchy: first show “needs review” and source delivery state, then recent evidence, then activity summaries. Keep every count linked to its supporting list, and always provide useful empty/error states.

## Suggested build order

1. Finish UI consolidation and responsive/accessibility review for the learner path and private workspace.
2. Make one supported connection flow demonstrable end to end with a synthetic test event and honest received-time status.
3. Improve finding detail: evidence, plain-English meaning, benign explanations, next check, and limits.
4. Add a case timeline that links only records users can see in their workspace.
5. Build a safe detection test workflow with positive/negative fixtures; then evaluate multi-event correlation.
6. Add an optional AI explainer only after its data disclosure, redaction, provider boundary, and evaluation gates are designed.

## What “take from open source” should mean

Reuse **workflow lessons and compatible standards**, not another product’s visual identity or unreviewed code. If copying any code, rules, schemas, or documentation, record the exact repository, version, file, copyright, license, notices, and modifications before merging or redistributing it. Rule/content licenses can differ from the platform’s software license.

| Project | Relevant ideas | Reuse boundary |
|---|---|---|
| OpenSearch Security Analytics | Detectors, log-type mappings, findings, alert conditions, correlation, and Sigma-based rule workflows. | OpenSearch is Apache-2.0. Review component and dependency notices; preserve required attribution and license files. |
| Wazuh | Source/agent status, security event workflows, role controls, and rule-testing UX. | Wazuh’s engine is AGPL-3.0-or-later; other portions are generally GPLv2 with identified dual-licensed areas. Review the exact file and linking/deployment implications before reuse. Prefer workflow inspiration first. |
| Graylog | Clear event-definition lifecycle, aggregation/correlation, alerting, and replaying the search behind an event. | Graylog’s server-side public offering uses SSPL. Do not copy code or assume it is compatible with Veycord’s Apache-2.0 distribution. Use high-level workflow ideas only unless counsel approves a specific component. |
| SigmaHQ rules | Portable detection logic and useful rule metadata/provenance patterns. | Rule content uses Detection Rule License 1.1, separate from Sigma software/specification licenses. Review each rule’s tags, references, attribution, and redistribution terms individually. |

## Verification and product boundary

The implementation descriptions are based on the local product notes and source tree at the report date. They do not prove that the current VPS is running the same build. Veycord should not claim full site scanning, automatic remediation, comprehensive SIEM coverage, POPIA/GDPR compliance, or production readiness without separate technical and legal evidence.

## References

- [Veycord web app security product plan](../brain/00-Product/Web%20App%20Security%20Product%20Plan.md)
- [Veycord build map and traceability](../brain/09-Engineering/Build%20Map%20and%20Traceability.md)
- [Veycord visual design system](../brain/05-UX/Visual%20Design%20System.md)
- [OpenSearch Security Analytics overview](https://docs.opensearch.org/latest/security-analytics/)
- [OpenSearch Security Analytics overview page](https://docs.opensearch.org/latest/security-analytics/usage/overview/)
- [OpenSearch detection rules](https://docs.opensearch.org/latest/security-analytics/usage/rules/)
- [OpenSearch license FAQ](https://opensearch.org/faq/)
- [Wazuh dashboard](https://documentation.wazuh.com/current/getting-started/components/wazuh-dashboard.html)
- [Wazuh ruleset analysis](https://documentation.wazuh.com/current/user-manual/ruleset/index.html)
- [Wazuh repository license details](https://github.com/wazuh/wazuh)
- [Graylog event definitions](https://go2docs.graylog.org/current/interacting_with_your_log_data/event_definitions.html)
- [Graylog SSPL announcement](https://graylog.org/post/graylog-v4-0-licensing-sspl/)
- [SigmaHQ rules repository and DRL 1.1 notice](https://github.com/SigmaHQ/sigma)
