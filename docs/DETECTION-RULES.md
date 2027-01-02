# Authored detection catalog and revision policy

Batch005 implements the metadata/revision slice of SEN-209C. Six experimental authored rules run synchronously against each accepted event. A seventh, VC-008, counts failed sign-ins. VC-009 and VC-010 link events into stories (see below). These are deterministic examples, not a comprehensive detection engine. The public demo has a separate presentation catalog; it does not run this PostgreSQL pipeline.

## Inspect what runs

`GET /api/private/v1/rules` returns the current catalog in a `data` array. Use the same bearer authentication as other private routes; never put a key in a URL. No query parameters or client workspace selection are accepted. The shared authenticated read limit and no-store headers apply. The route does not query the database: availability of metadata does not establish database or collection health.

Each record includes ID, per-rule semantic version (numeric major.minor.patch only; no leading zeros, prerelease/build suffixes or components above 999999), name, owner, Apache-2.0 license, authored origin, experimental status, single-event evaluation mode, severity, required normalized attributes, rationale, false-positive guidance, technique mapping, and primary reference URLs. Predicates are excluded. Source of truth: `server/detections.ts`; behavior fixtures: `tests/detections.test.ts`. Current revision for each VC-001 through VC-006 is `1.0.0`.

## Counting failed sign-ins (VC-008)

One finding is raised when one connected app reports five failed sign-ins within five minutes. A failed sign-in is an event with the attribute `category: authentication` and either the outcome `failure`, `failed` or `denied`, or the action `login_failed`. Events that already carry a `failureCount` are left to VC-002. Counting happens inside the same transaction that saves the events, for the app that owns the key, and never across workspaces. While an attack continues, no second finding is created for the same period.

An administrator can raise the number to at most 25 under **Settings**, for the whole workspace. The rule cannot say which account was targeted, because the connection code sends no personal details. **Practice attack** on the Get started page sends clearly labelled made-up events through the same path.

## Attack stories (VC-009 and VC-010)

Two rules link events by who caused them. An event is linked only when its sender says who that was:

| Link | Comes from | Valid in |
|---|---|---|
| Same account | `attributes.personCode`, or `user` | One app |
| Same visitor | `attributes.visitorCode` | One app |
| Same visitor | `srcIp` (an IPv4 address, or a /64 for IPv6) | Every app of the workspace |

Codes are 16 to 64 lowercase hexadecimal characters. Events at the same time are never linked for that reason. Private addresses are ignored. When more than three named accounts signed in to one app from one visitor within a day, that visitor is treated as an office or proxy and only the account counts. Links are stored as hashes, never cross workspaces, and never appear in a finding, alert or email.

- **VC-009, medium:** a sign-in worked after at least the workspace limit of failures within an hour. An open finding covers the same account and visitor for twelve hours, and nothing when the visitor is unknown. Signing in to another account in between does not start the count again.
- **VC-010, high:** within a day of an open VC-009, the same account or visitor added an administrator or application password, changed an email address, installed or removed a plugin or theme, tried to edit a file, deleted an account or switched monitoring off.

An open VC-010 covers later changes by the same account and visitor for a day (one hour when the visitor is unknown), unless a later one is worse: a new administrator, an application password, or monitoring switched off. One attack usually raises three alerts: guessing, getting in, and changing something. `GET /api/private/v1/findings/:id/story` returns up to 40 steps within a day of a finding.

Limits: the starter code for Next.js and Express sends an account code but no visitor code, because apps behind a proxy often see the wrong address. It can therefore raise VC-009, but one visitor who tries many accounts is not linked, and it reports no changes for VC-010. An app that runs in several copies, as on Vercel, can send a sign-in that worked up to seven seconds before failures that another copy still holds (a minute after a problem); those failures do not count for VC-009, also not for the next sign-in when the workspace is over half full. In a workspace that is over half full, a sign-in that only repeats others of the last hour is not kept. The starter code holds at most 100 events between two deliveries, so a flood of many made-up accounts can still push out the failures of a real one; the flood itself raises VC-008. The starter code for Laravel reports failed sign-ins only and says nothing about who, so it raises no stories. An attack slower than the limit within an hour is missed, and so is a change that arrives before its sign-in. When a workspace is more than half full, some failed sign-ins are not kept and a story can be missed. Attackers who share an address with more than three people, or who sign in to more than three accounts of their own, are linked by account only. An app that sends addresses but no accounts can link colleagues in one office. Linking may take 1.5 seconds per delivery; after that it is skipped, `stories.skipped` is logged, and the events are stored.

## Preserve historical evidence

New evaluated findings store `ruleVersion` with the rule ID, reason and bounded field evidence in the same ingestion transaction. Duplicate workspace/source/event IDs do not re-evaluate or rewrite a finding even after a rule update. Existing findings and manually authored seed findings have a null revision; the interface labels this **Version unknown**. Never infer a historical version from today's catalog. Migration004 adds only a nullable column/check constraint; no historical data is backfilled.

The catalog describes the current build. It is not a historical registry. Use the source commit and Git rule history for older definitions; source history and releases must be retained. Version metadata is a maintainer assertion, not a cryptographic signature or independently verified provenance.

## Change and rollback procedure

1. Open a protected pull request describing the behavioral change, required telemetry, source enrichment assumptions, runtime bound, false positives, and security impact.
2. Bump the affected rule's version for predicate, field contract, severity, rationale, or mapping changes. Major: incompatible contract; minor: compatible detection behavior addition; patch: correction. Do not change an existing released definition without a version bump.
3. Add authored/licensed positive, near-miss, missing-field and regression fixtures. Confirm other rules do not gain unintended matches. Record any upstream content/license before importing it.
4. Run build, unit/API, actual PostgreSQL and recovery checks; review CI and limitations before protected merge. Keep status experimental until representative, consented validation establishes precision and recall.
5. To roll back a bad rule, revert its implementation through a protected PR and assign a new increasing revision (e.g. a corrective patch). Deploy that reviewed build. Do not downgrade the database, erase findings, or replay events automatically. Cases and existing evidence stay intact. No runtime rule switch or automatic rollback service exists.

## Remaining SEN-209C work

Time-window and late-event correlation, durable rule history, configurable enablement/tuning, suppressions with attribution/expiry, a false-positive review workflow, and measured detection performance remain open. VC-002 consumes a source-reported count; VC-003 rarity and VC-004/005 approval/change enrichment come from the source. This catalog does not add missing telemetry or validate these upstream judgments. See the brain's Detection Coverage note and remaining release gates.
