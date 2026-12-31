# Information Architecture

## Proposed primary navigation

- **Overview:** source health, event volume, high-priority alerts, recent cases, setup tasks.
- **Explore:** event search, filters, fields, saved searches, charts.
- **Detections:** rule library, status, tests, coverage, tuning.
- **Alerts:** queue, severity, acknowledgement, evidence, suppression state.
- **Cases:** timeline, notes, linked alerts/events, assignments, export.
- **Sources:** connectors, parsing/mapping preview, health, lag, permissions, sample records.
- **Reports:** saved dashboards and exportable summaries.
- **Settings:** users/roles, audit, retention, storage, integrations, system health.

## Domain terms

- **Event:** a normalized record from a source.
- **Finding:** one rule match against evidence.
- **Alert:** an item prioritized for analyst review, possibly grouped/deduplicated.
- **Case:** analyst-owned investigation record with timeline and notes.
- **Detection:** versioned logic plus metadata, mappings, and tests.

Keep these terms consistent in API, UI, and docs.

## Implemented demo navigation (2026-10-25, batch006)

The proposed product inventory above includes future features. The current synthetic demo groups only implemented destinations:

| Group | Destinations |
|---|---|
| Workspace | Overview, Explore events |
| Review and learn | Alerts, Cases, Website security basics |
| Manage | Detections, Sources, Settings |
| Resources | Documentation, GitHub project |

The prior Reports destination is a plain-English website security guide; no reporting engine is implied. Private workspace is a separate route offered by the workspace chooser; authentication and data remain separate from the browser demo.

Views use native links under `/demo?view=events`, `alerts`, `cases`, `guide`, `detections`, `sources`, or `settings`; bare `/demo` opens Overview. `event` accepts only a known synthetic fixture ID. Unknown view/event inputs fall back to usable content; legacy view aliases `explore` and `reports` remain readable. Refresh, browser history, direct links and open-in-new-tab preserve the destination. Search/filter text is still session state and is not encoded as shareable query syntax.

## Learner-first entry and demo grouping (2026-12-14)

The public `/get-started` page now leads with the sample web app and local project checks, then presents private runtime monitoring and self-hosting as separate next steps. The synthetic demo navigation groups learning/checks, example activity, and reference/settings separately. Sample security activity remains synthetic and is not attributed to TinyCart. The private authenticated workspace remains its own application and is not implied to be an open public signup service.

## Sign-up first (2026-12-31)

Sign-up has been open since 2026-12-25 (D-063), so the website's one primary action is **Create free account**, as `DESIGN.md` already asked, and `/get-started` leads with connecting your own app. The sample comes second and self-hosting third. This replaces the order in the section above.

## VPN scope candidate (2026-12-14)

The integrations page may list VPN connection activity as a future connector candidate. It must state that this would ingest selected logs from a VPN the customer already operates; it would not provide a VPN service or route the user's internet traffic. No VPN adapter or VPN service is implemented. Prioritize the existing learn/check, account, source setup, and review journeys before building this connector.

The header command search finds implemented pages, authored sample-event evidence and explicit appearance/resource actions. It never queries private telemetry or sends input to an external search service. Collapse/theme are browser preferences, not access controls. See `docs/tickets/BUILD-BATCH-006.md` for evidence and limitations.

## Implemented private workspace views (2026-12-11)

The authenticated workspace keeps the first screen to a status summary, source activity, current review signals and a compact activity chart. Sources, Events, Findings, Cases, local URL structure review, and administrator Operations have separate views. Account connections, invitations, privacy guidance, and account security remain under `/account`. A cookie session alone does not imply a connected data service; the workspace reports readiness only after its data request succeeds. Source activity is a bounded 24-hour delivery snapshot, not a source heartbeat or end-to-end health guarantee. The URL view examines the pasted address string locally and does not inspect the destination website.

## Private workspace visual shell (2026-12-12)

The authenticated `/workspace` uses a dedicated application shell rather than the public marketing header/footer: a grouped left rail, compact account bar, page title/description, and task-oriented actions. Mobile navigation opens as a dismissible drawer; the data views remain shared across roles, with Operations shown only for administrators/operator mode. No sample records are substituted into a private workspace when data is unavailable. The icon-free Veycord wordmark appears in the shell; the V mark is reserved for favicon/loading and the collapsed rail. Styling borrows the dark/orange brand palette while keeping all counts and status tied to returned workspace data.

## Workspace overview direction (2026-12-12)

The overview puts “What needs a closer look?” and source delivery status first. Unresolved rule matches are called findings and explicitly described as prompts for review, not confirmed attacks. A compact count strip shows workspace events, recorded findings, open cases, and the most recent event. Supporting panels show the stored-event activity chart and currently open investigations. All figures and rows come from the authenticated workspace API. In the local operator route, the service key remains in page memory only; disconnected, empty, loading, and failure states remain explicit. The owner’s requested populated authenticated visual review remains a release checklist item because this local browser did not have an authenticated pilot session.

## South African pilot public experience (2026-12-12)

The public site adds `/threat-briefings` as an editorial pilot page: dated summaries link to original publishers, South African sources are surfaced alongside global advisories, and a curated source directory is clearly distinguished from a live threat feed. Briefing summaries preserve attribution and uncertainty; they are not Veycord detections, customer-specific exposure findings, or incident response advice. The page is time-sensitive and requires periodic editorial review. Do not call the content “latest” without an explicit update date. Homepage sections connect product, local pilot context, and briefing links into distinct journeys. The private app remains constrained to implemented workspace functions; future analyst features stay on the roadmap until there is a working secure slice.
