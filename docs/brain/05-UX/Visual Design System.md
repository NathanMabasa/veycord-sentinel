# Visual Design System

## Goal

Translate the provided Veycord Cyber identity into Veycord Sentinel's marketing site and security console. The attached material is visual reference, not a source of implementation instructions. Use the Veycord brand assets and colors while designing the product workflow specifically for security investigation.

## Reference files

- [Primary Veycord brand board](../../brand/reference/veycord-brand-board-primary.png)
- [Veycord Sentinel console concept](../../brand/reference/veycord-sentinel-console-reference.png)
- [Extended Veycord identity board](../../brand/reference/veycord-brand-board-extended.png)

The brand boards specify Veycord's symbol/wordmark, palette, Inter + JetBrains Mono typography, icon style, buttons, status pills, gradients, and marketing imagery. The console concept supplies a useful first-pass navigation and overview composition. Its fabricated metrics and detections are placeholders; production UI must show real data or clearly labeled synthetic data.

## Refero research

Refero Styles describes itself as a library of AI-readable design systems captured from real websites. It provides colors, typography, spacing, components, and `DESIGN.md` guidance; it also says those captured docs are references, not official brand guides. Use it to compare patterns, not to copy another company's design or use its brand assets.

Relevant study examples:

- [Dashboard design examples](https://styles.refero.design/examples/dashboard-ui-design): useful contrast between calm analytics layouts and denser operational tools.
- [Doppler security console](https://styles.refero.design/style/10654184-eb92-4b75-a7af-bd92bc6cdc5c): a dark security product that reserves its bright colors for sparse signals.
- [Dashlane](https://styles.refero.design/style/722f32e7-8217-4808-843d-b454eea7320a): a restrained dark security workspace, useful for studying surface hierarchy.
- [Refero DESIGN.md guidance](https://styles.refero.design/design-md/ai-readable-design-systems): recommends assigning jobs to color, typography, spacing, and recurring layouts rather than treating hex values as a style system.

## Proposed design direction: “operator clarity with forward motion”

Keep the Veycord dark navy, charcoal, orange, and amber identity. Let the mark and orange accent communicate brand and primary action. Use mostly neutral surfaces for the console, with functional colors reserved for severity, health, and workflow status. The public landing page should lead with a strong product statement and a realistic, clearly synthetic interface preview. Inside the console, the memorable quality should be fast evidence scanning and clear relationships between source, event, detection, alert, and case.

### Palette roles

| Token | Reference value | Use |
|---|---|---|
| Midnight Navy | `#0B1220` | Main canvas and trusted dark foundation |
| Charcoal | `#111827` | Navigation and primary working surfaces |
| Raised surface | `#172131` | Menus, selected rows, secondary panels |
| Border | `#273449` | Subtle structural separation |
| Warm White | `#F8FAFC` | Primary text and light content surface |
| Muted Slate | `#334155` | Secondary UI and low-emphasis text |
| Veycord Orange | `#FF6A00` | Primary action, selected navigation marker, brand mark |
| Amber | `#FFA34D` | Highlight and investigating/warning signal |
| Green | `#10B981` | Healthy/resolved states |
| Red | `#EF4444` | Critical/error states |
| Blue | `#3B82F6` | Informational states |

The two brand boards differ slightly on Amber (`#FFA34D` vs `#FFA53D`). Use `#FFA34D` provisionally because it appears in the extended board and image examples; source a canonical token file from the brand owner before freezing CSS tokens.

### Typography

- Inter for navigation, headings, body copy, tables, and controls.
- JetBrains Mono for queries, hashes, IP addresses, event IDs, and selected precision timestamps.
- Use sentence case in the product. Brand artwork may retain the tracked uppercase wordmark treatment.

### Console composition

```text
┌───────────────┬─────────────────────────────────────────────────────┐
│ Veycord mark  │ Search events, assets, detections…       Alerts/User │
├───────────────┼─────────────────────────────────────────────────────┤
│ Overview      │ Page title + time range + explicit primary action   │
│ Explore       ├─────────────────────────────────────────────────────┤
│ Detections    │ Source health / ingest status / active work summary  │
│ Alerts        ├─────────────────────────────────────────────────────┤
│ Cases         │ Evidence-first table or chart selected for the task  │
│ Sources       │                                                     │
│ Reports       │ Details open in a side panel or dedicated route     │
│ Settings      │                                                     │
└───────────────┴─────────────────────────────────────────────────────┘
```

Use the concept board's left navigation, global search, time selection, recent alert list, and threat-activity chart as a starting structure. Refine labels to the actual product model: **Events, Findings, Alerts, Cases, Sources, Detections**. The reference's “Threats / Assets / Vulnerabilities” are not all in the agreed MVP and must not be added just to fill out the dashboard.

## Screen-specific rules

### Overview

- Lead with unresolved findings in plain language and the bounded source-delivery snapshot so users see what to review and which sources sent events in the last 24 hours.
- Keep workspace totals in a compact count strip; show the actual stored-event activity and open cases below it, not decorative KPI tiles.
- A finding is a reason to investigate, not a verdict. A quiet source is a 24-hour delivery observation, not a source-system health guarantee.
- Put recent alerts and active cases in scannable lists; charts should support a question or action.

### Explore

- Prioritize search input, time range, query mode, filter chips, event count, and field list.
- Results table should expose timestamp, source, host, severity (when present), event name, and useful preview.
- A row opens normalized and raw evidence with parsing provenance.

### Detections and alerts

- Show severity, status, last run, source coverage, and test state in text as well as color.
- Alert details answer “why did this fire?”, “what evidence matched?”, “what should I check next?”, and “what is the current case/disposition?”
- Do not equate severity with confidence or imply a rule match proves maliciousness.

### Sources

- Show last event, event rate, parse success/failure, mapping state, permissions, and retention.
- Make source onboarding an explicit guided flow with sample preview and a clear disclosure before real logs are uploaded to hosted Sentinel.

## Asset handling

The application and public site use the owner-supplied mascot-free wordmark at `public/brand/veycord-wordmark-v2.png` and the compact orange panther at `public/brand/veycord-panther.svg`, which is also the loading screen. The older panther lockup is retained only under `docs/brand/reference/` and must not be used in product navigation or connection screens. The wordmark filename is versioned to prevent browsers and CDNs from reusing a cached prior logo. The brand boards remain references rather than production assets. Do not crop the icon from the horizontal lockup.

The browser and home-screen icon is the owner-supplied orange jaguar on black (2026-12-26): `public/favicon.ico`, `public/favicon.svg`, `public/apple-touch-icon.png` and `public/icon-512.png`. It replaced the V mark everywhere on 2026-12-26.

## Product-specific restraint

- Keep promotional mountain imagery on landing pages and sign-in/onboarding moments; avoid it behind operational tables.
- Orange is the Veycord voice and action color; red remains critical, amber warning/investigating, green healthy/resolved, and blue informative.
- Status is never communicated through color alone.
- Keep data density intentional: an analyst view can be dense, but labels, alignment, sorting, and keyboard access must keep it readable.
- Keep illustrative sample data visibly marked; never show hard-coded threat counts as real production telemetry.

## Readability implementation rules (2026-10-23)

Use the Refero guidance as pattern research, not a visual template: decide the information hierarchy first, define type and surface roles, and keep operational interfaces calm. The first implementation was too small overall; its compact 8–10px typography made ordinary content hard to read.

- Public body copy: 16–18px desktop, 14px minimum on narrow mobile; navigation and ordinary buttons: 14px desktop and 11–13px mobile.
- Console page titles: 25–30px desktop, at least 22px mobile. Main table cells and workflow descriptions: 12–14px desktop, 10–12px mobile. Compact metadata may be 10–11px desktop and 9px mobile when it is secondary and not the only label.
- Do not scale the whole console down to fit. Use horizontal table scrolling on narrow screens and prioritize the key columns.
- Write buttons as visible actions: “Try the sample workspace”, “View the source code”, “Create case”, “Resolve”, “Save preferences”. Avoid generic “Open”, “Explore”, or icon-only actions when a text label fits.
- Use neutral surfaces and a clear primary action. Remove decorative metrics, glow, and status colors when they do not answer a user question.

This direction follows Refero's dashboard advice to choose analytical versus operational hierarchy intentionally and its design-system guide to define named roles for canvas, surface, text, type, and restraint. Refero references: [dashboard examples](https://styles.refero.design/examples/dashboard-ui-design) and [AI-readable design systems](https://styles.refero.design/design-md/ai-readable-design-systems).

## Public site and private pilot refresh (2026-12-12)

The latest owner direction uses SentinelOne as a reference for page hierarchy and cinematic motion, while retaining Veycord’s own charcoal/navy/orange brand and product language. The public homepage leads with a wide editorial hero, moving orange signal landscape, and a clearly synthetic product preview; subsequent sections give platform, South African pilot context, briefing, and resource content their own space. `/platform/data-pipelines`, `/platform/investigations`, `/platform/url-review`, and `/threat-briefings` are distinct entry paths. The generated hero image is a decorative marketing asset only. The signed-in workspace remains a real, data-backed interface; its first view should use plain-language attention items before analyst detail. Avoid importing Pro-only or unreviewed library code; prefer existing GSAP and accessible native patterns until a dependency has a clear license, runtime, maintenance, and bundle case.

## Landing page direction v2

The first landing hero's CSS-generated signal illustration and floating labels (authentication activity, network flow review, detection evidence, synthetic event stream) felt artificial and obscured the product. Remove that direction. Use a direct editorial/product-led hero: plain-language product statement and actions on the left; a real interface preview on the right populated from the same clearly synthetic fixtures as the demo. Describe actual capabilities only; do not imply live ingestion or a deployed hosted service. The hero preview is a representative interface, not a live security dashboard.

Refero scan for this iteration: its dashboard collection recommends choosing between analytics, workspace, and operational visual systems and calls for calm hierarchy over equal-weight cards; its DESIGN.md guidance recommends role-based palette/type/surface decisions and restraint in imagery. The selected adaptation retains Veycord's navy/orange brand while using more editorial breathing room on the landing page and denser, readable treatment inside the console. No Refero site or brand assets are copied.

## Related notes

[[First Run and Learning Path]] · [[Information Architecture]] · [[Engineering Skills and Agent Guidance]]


## Public site direction v3 (2026-10-23)

The public experience now uses a docs-led open-source product structure: a direct product hero with a fixture-backed console preview, an explicit sample-data disclosure, Product, Docs, Roadmap, Security, Community, and interactive Demo routes. The hero preview reuses the demo event fixtures and is explicitly labeled synthetic; it is not a live service claim.

Use the Veycord navy/orange identity with a dark product-led hero and clear type hierarchy. Each page answers one visitor question: what it does, how to try it, how the project is staged, what security guarantees do and do not exist, and how to follow/contribute. On small screens, expose every primary destination through an expandable navigation menu. (The white information-page treatment was superseded by the cross-page dark system dated 2026-11-24.)

The GitHub CTA must resolve to a configured repository only when `VITE_GITHUB_REPOSITORY` is valid. Until a real public repository is configured, route to the Community status section and state plainly that publication is pending; do not link to a generic GitHub home or imply source is already available.


## Dashboard layout and motion pass (2026-10-23)

The console supports a saved light/dark theme preference in browser storage. Keep both themes semantic and readable; theme is only a presentation preference and grants no security boundary. At desktop widths, use a stable navigation rail, a flexible content column, and a four-to-two-to-one metric grid. At phone widths, make panels single-column, keep controls touch-sized, and use horizontally scrollable data tables rather than shrinking table typography. Primary dashboard copy should remain comfortably readable; compact table mode is an explicit preference.

Do not animate security signal values in ways that imply live telemetry. The landing page uses no decorative reveal animation; keep its product content readable and stable on first paint.

Current API status (2026-10-24): the browser console still reads bundled fixtures. A separate Hono Fetch-compatible read-only API over those same synthetic fixtures runs through Vite development and preview middleware. `docs/API-v1.md`, `/docs#api`, and `/docs/api` document/exercise its implemented health, events, event detail and detections routes. Static-only hosting does not include the API. The separate private `/workspace` now supports server-configured service-key access, bounded ingest and PostgreSQL persistence (D-017). Interactive identity/roles and approved hosted real telemetry remain pending.


## Corporate site refinement and references (2026-10-23)

New Refero scan emphasizes three useful patterns for Veycord: Refero's own editorial ink-on-white system for strong type hierarchy and restraint; data-infrastructure marketing patterns for technical proof and disciplined grids; developer-tool guidance to lead with documentation and product evidence. Adapt them rather than copy their identity: keep Veycord's navy and orange, use a sticky but quiet header, generous consistent section rhythm, real fixture-backed product preview, restrained line borders, a single-column mobile flow, and explicit page-specific evidence. Avoid ornamental cards, fake metrics, and dramatic animation.

References: [Refero design resources](https://styles.refero.design/ai-agents/design-resources), [Refero developer-tool prompts](https://styles.refero.design/ai-agents/devtools-design-prompts), [Refero editorial style reference](https://styles.refero.design/style/3f296d6e-6a1c-45db-829b-afb078d49ab4).


## Verified hero, startup and navigation (2026-10-24)

The hero uses two concise lines, “Security data. Clear decisions.”, with bounded fluid type. Copy and product evidence have balanced desktop columns; the preview stacks below the copy on narrow screens. The primary action remains within the first viewport at 1440×900 and 1280×800. Do not reintroduce forced sentence breaks or unrestricted display scaling that pushes the action below the fold.

`Bootstrap.tsx` dynamically loads the application module. A small static branded startup state appears while that module loads; GSAP fades it out over 280ms once the module is ready. There is no minimum wait or fabricated progress. Reduced motion dismisses the splash immediately after readiness. Normal internal navigation does not replay the loader. Failed module requests show a reload action, and JavaScript-disabled browsers get a useful static explanation. Application content is inert during startup.

Mobile console navigation is a modal navigation surface while open: background content is inert, focus stays within its controls, Escape closes it, focus returns to the trigger, and scrolling is restored. Public route navigation resets scroll and focuses the new heading; fragment links retain their target behavior.

Evidence: `docs/audit/browser-results.json`, `docs/audit/bootstrap-results.json`, `docs/audit/design-audit.md`, and screenshots under `docs/audit/screenshots/`. Browser checks cover workflow persistence, exports, filter behavior, storage failure, keyboard navigation, API success/static fallback, and responsive overflow. They are regression evidence, not a claim of complete WCAG conformance or production security assurance.


## Dashboard clarity update (2026-10-25, supersedes smaller console minima)

Use 14px minimum ordinary console content, 16px inputs, 12px secondary metadata and 44px action targets. Light is the default for a new demo session; preserve the user's theme preference. Distinguish synthetic dataset status from live telemetry. Remove decorative green live pips, duplicate search controls and unrelated sparkline trends. Use fixture-derived source counts with exact numeric values and native event inspection buttons. Styling patterns were researched from official shadcn/ui and Watermelon UI; existing React/native CSS is retained without executing third-party registry installers. See `docs/audit/DASHBOARD-PATTERN-REVIEW.md`.

The startup animation has a 1.2-second readiness deadline after module load; a stalled animation frame must not block the ready workspace. This is a maximum handover limit, not a minimum artificial wait.

## Sentinel console redesign (2026-11-09)

The analyst workspace now defaults to the Veycord dark navy palette while retaining a saved light-theme option. Use layered charcoal surfaces, compact but readable evidence tables, and orange only for brand actions and current navigation. Severity and workflow state keep their own semantic colors and labels. The reference console informs density and hierarchy; counts remain fixture-derived and the implemented navigation model remains Workspace, Investigations, and Manage. Preserve the synthetic-data disclosure. This supersedes the light-by-default choice in the 2026-10-25 dashboard clarity update.

The public homepage now carries the dark Veycord identity from its header through the footer, with open-source product copy, real project routes, and the synthetic preview as its main visual proof. Do not borrow the reference site's service claims, fake figures, or fictional staff imagery. (Supporting pages now follow the cross-page dark system dated 2026-11-24.)

## Navigation refinement (batch006)

Use 268px expanded and 80px collapsed desktop navigation; the phone drawer uses full labels. Keep the brand/workspace chooser fixed above a scrollable grouped body and stable resource footer. Light/dark tokens, 14px ordinary labels, 12px secondary text and 44px controls remain the baseline. Counts reflect unresolved alerts and open cases; no decorative live status or fictional user identity.

New focused navigation/configuration/search modules retain React Router, Lucide and native CSS/dialog. See `docs/audit/NAVIGATION-DESIGN-PLAN.md` for primary shadcn/Atlassian/Refero references, selected design and rejected alternatives. No template code or new UI dependency was imported. Native links, query-state history, keyboard search, layout-phase destination focus, modal closure before route focus, mobile trapping/return and native accessible labels were checked. Automated coverage is evidence of a subset, not full WCAG conformance.

## Homepage and dashboard redesign (2026-11-09)

The homepage now leads with original Veycord panther artwork and a two-line product statement; the product preview follows the proof strip. Keep the public site dark and brand-forward. The logo lockup remains its own asset and is used without the marketing slogan in the application. (See the cross-page visual refinements dated 2026-11-24.)

The console overview now places a fixture-derived event activity chart beside alert triage, then recent records and starter detections. The chart groups actual event timestamps into 20-minute buckets and labels the synthetic record range. Do not restore decorative trends or add fictional tenant counts, coverage metrics, operators, or live status signals. This supersedes the earlier source-count overview chart preference where that conflicts with the new time-based fixture view.

## Plain-English web app builder direction (2026-11-09)

Owner direction: lead with a sample web app for builders who may not have a security background. Present practical questions about sign-in, user-data access, private keys, and errors before analyst terminology. Pair code/configuration checks with runtime application activity as the intended product path. Clearly distinguish advice and synthetic computer/network examples from actual findings; the current application does not scan a repository, deployed site, or live app logs. A security signal is a reason to check, not proof of compromise.

## Cross-page dark visual system (2026-11-24)

Owner direction: use a consistent dark Sentinel appearance across the public site, supporting pages, account surfaces, and application workspace. Use the ink canvas (`#090f17`), raised navy surfaces (`#101823`, `#151f2b`), cool gray borders (`#263446`), readable off-white text, and orange for brand actions and navigation. Preserve red, amber, green, and blue for their existing semantic meanings. Avoid isolated light cards or light page backgrounds.

The supplied horizontal lockup includes a black matte. Blend it with `screen` on dark surfaces so the matte disappears while the panther and white/orange wordmark remain visible. Use the complete lockup at every size; do not crop the panther out of the horizontal bitmap. Keep the no-slogan application lockup. Existing Veycord panther hero art is the first-choice illustration; on narrow screens, keep it below and visually behind the main copy and controls.

Lead the product story with two distinct paths: practice plain-English checks on the synthetic sample site, or run the separate private workspace for bounded event storage and review. State that repository scanning, deployed-site scanning, app-specific monitoring, and automatic fixes are still being built. Do not present computer/network fixtures as activity from the sample web app.

## Reference-led landing and overview refinement (2026-11-24)

The owner asked to remove live-looking dots and avoid a generic AI-generated visual style. The synthetic-data label is text in a neutral badge, without a pulsing or glowing status mark. The landing hero uses the supplied panther artwork in a bounded two-column layout and a product preview that shows the actual TinyCart learning checklist. Motion and decorative glow were removed so the product and next action carry the page.

The workspace overview follows a SIEM reading order: fixture-derived summary values, activity and items to review, then event evidence and example rules. The TinyCart practice checklist follows this overview. The design uses the security-specific hierarchy of [Elastic's Detection & Response dashboard](https://www.elastic.co/docs/solutions/security/dashboards/detection-response-dashboard) and [Splunk Incident Review](https://help.splunk.com/en/splunk-enterprise-security-7/user-guide/7.2/incident-review/overview-of-incident-review-in-splunk-enterprise-security), and the density guidance from [Refero's dashboard examples](https://styles.refero.design/examples/dashboard-ui-design). Use the hierarchy patterns only; keep all counts tied to actual fixtures and retain plain labels, synthetic-data disclosures, and Veycord's own identity.

## Private workspace separation and URL review (2026-12-11)

The private `/workspace` route contains investigation work; `/account` contains sign-in, source connections, invitations, governance guidance, and account security. The private app root and successful password/MFA verification open the workspace. The private workspace uses dark raised surfaces, a bounded content width and chart height, and distinct Overview, URL, Events, Findings, Cases, and administrator Operations views. Overview prioritizes latest activity, findings, open cases, and up to three unresolved signals; source and severity chart breakdowns stay collapsed by default. Workspace connection status reflects a successful data load, not the presence of a session cookie. The URL reviewer is a local text-only helper: cap input at 2,048 characters, accept HTTP(S) only, never request or resolve the destination, never display query values, and describe results as structural review signals rather than a safety verdict.

## Owner-directed website identity update (2026-12-12)

The current public-site direction uses a typography-only Veycord Sentinel wordmark in the header, hero, preview, and footer. Do not place the V mark beside the hero wordmark. Use the owner-provided V mark for the favicon and application loading screen; a compact version may identify the collapsed console rail. The homepage product illustration is a clearly labeled synthetic private-workspace preview, with illustrative counts only. Platform, Solutions, Resources, Company, and Blog pages describe shipped behavior and roadmap separately. Preserve South African project origin language without implying government approval or regulatory compliance. This owner direction supersedes the earlier mascot-led homepage and full lockup instructions above.

The Company page may use the original generated editorial image at `public/brand/veycord-company-story.jpg`; it is illustrative and is captioned as generated rather than represented as an actual customer, team, or office photograph. Retain the small orange accent, warm charcoal surfaces, and restrained single GSAP hero entrance. Respect reduced-motion preferences and keep all interface-preview figures explicitly synthetic.

## SentinelOne page-composition review (2026-12-12)

The owner asked for a higher front-end craft bar informed by SentinelOne's public site and product, with Veycord branding and product methodology. Reference observations and Veycord's complete page-by-page direction are recorded in the root `DESIGN.md`. Adapt the hierarchy, variety, editorial confidence, and navigational depth; do not reuse its identity, visual assets, claims, or copy.

The public site uses a compact editorial bulletin, grouped platform/resource navigation, and a clear sign-in or demo action. The home page follows a short hero, product proof, open-source/self-hosting context, an explainable event-to-investigation story, South African project context, curated reporting, and an action. Inner pages now use page-specific composition: Solutions is human and audience-led; platform topics use separate labeled pipeline, evidence, and URL-review diagrams; Field notes use an editorial reading list; Company pairs the project's origin with explicitly illustrative imagery; threat briefings retain publisher/date provenance and curated-feed boundaries.

The private application keeps the operational navigation and API-backed data model. Its first-run state has one connection panel followed by a quiet empty state. Avoid fake telemetry or artwork inside the logged-in console. A full dashboard hierarchy and all authenticated subpages remain the next application design work after the public-page review is complete.

## Owner direction correction (2026-12-12)

The homepage hero should follow SentinelOne's current composition: centered, concise claim and actions over an immersive animated background, with a wide product visual entering from the lower part of the first screen. Use Veycord's charcoal and orange signal landscape and existing GSAP. The app capture is not ready yet, so show a plainly labeled workspace placeholder without fabricated counts, alert names, or activity. This direction supersedes the earlier left-copy/right-console hero treatment above.

The private workspace's disconnected first-run view now uses a concise service-key panel and a three-step setup path. The steps describe connection and real event delivery; they are not event data. Keep all dashboard measures API-backed and preserve the no-sample-records behavior. This first-run refinement does not complete the wider authenticated dashboard redesign or the mobile route review.

## Application overview refinement (2026-12-12)

The active dashboard pass prioritizes unresolved findings and bounded source delivery, then a compact set of workspace totals, event activity, and open cases. Counts are keyboard-accessible links to their matching views. Findings shown in the overview are a bounded subset; label the badge as rows shown rather than implying it is the total queue. Remove nested row cards inside the main finding/source panels so the two levels of hierarchy remain clear. Keep charts tied to the workspace analytics response and avoid animation that could imply changing telemetry. The mobile navigation drawer behaves as a modal: focus stays inside, Escape closes it, background scroll is locked, and focus returns to the menu trigger. Review the populated experience only with an authorized workspace session; do not generate or fabricate tenant records to create a screenshot.

## Product-led dark public website (2026-12-20, supersedes earlier public-site rules)

Owner direction: the public site should feel alive and product-led, with Neon and Vercel as register references only. It uses a flat near-black canvas with no gradients, Veycord orange as the only accent, two-tone headings instead of eyebrow labels, and synthetic product panels as the main visuals: a live event rail with a Pause control and a keyboard-accessible product tour. A light enterprise pass was built and rejected the same day as too text-heavy and bland. The light rules are not kept. Public styles are scoped to `.site-public`; the private application keeps its own styles. See `DESIGN.md` (Public website direction) and decision D-050.

## Calm workspace (2026-12-24, supersedes the private workspace layouts above)

Owner direction: keep the tables, and make the workspace less overwhelming. References are the findings queue, timeline and side panel of [Splunk Enterprise Security](https://help.splunk.com/en/splunk-enterprise-security-8/user-guide/8.0/mission-control/overview-of-mission-control-in-splunk-enterprise-security) and the search bar, histogram and message list of [Graylog](https://docs.graylog.org/en/4.0/pages/searching/widgets.html). Only the reading order is borrowed, not their appearance.

- **Menu:** every page has its own link, grouped as Overview, Monitor, Investigate, AI and Manage. A shorter six-link menu was built first and rejected by the owner: hiding pages behind tabs and Settings made them harder to find.
- **Dashboard:** charts before lists. Events per hour and open findings by severity, then findings per day, the busiest apps and attack attempts by country, then a short review table beside each website's last 30 days. Every chart has the same numbers in words, and choosing a part opens what it counted. The server counts findings per day and lists open findings first, most serious first, so the 100-item limit cannot hide an urgent one. A failed count says so instead of showing zero.
- **Lists:** one plain table style without boxes. Choosing a row opens its details beside the list, or over the full screen when there is no room beside it. Findings are ordered most serious first, then newest.
- **Search:** one search box, a time range and a Filter button. The chart and the exact count always answer the same question as the list, through `/event-counts`. Choosing a bar narrows the time range. Choosing a host, person or address in the details searches for it.
- **Words and times:** the dashboard headline says what needs attention. It says "Nothing needs you today" only when every check behind it has loaded, and always shows when the last event arrived. Lists use short times, and details show the full time.
- **Colour:** red and yellow only mark something that needs attention, always with words. Orange is for the main button and links.
