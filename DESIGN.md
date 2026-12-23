# Veycord Sentinel design direction

This document is the working visual and interaction standard for the public website and private application. Use SentinelOne as a reference for craft and page composition, while keeping Veycord’s identity, product scope, and South African origin distinct.

## Public website direction (2026-12-20, supersedes the public-site rules below)

The owner asked for a site that feels alive and product-led, in the spirit of the current Neon and Vercel sites: show the product instead of describing it. Use those sites for register and layout only; never copy their copy, logos, artwork or claims.

- **Audience and action:** small teams and South African businesses that run web apps or WordPress sites. The single primary action is **Sign up** (app sign-up), filled in Veycord orange; **Try the demo** is the secondary action.
- **Surfaces:** flat near-black canvas `#08090C`, panels `#0E1014` and `#14171C`, hairlines `#1E2229` and `#2B3039`. Text `#F4F5F7`, copy `#A3A9B4` (8.4:1), muted `#848B97` (5.6:1). No gradients, glows or background washes.
- **Accent:** Veycord orange `#FF6A00` (6.9:1 on the canvas) for the primary button fill, live data, icons in links and focus rings. Green and amber appear only as data states inside product panels.
- **Headings:** no label pills, eyebrows, dots or accent bars above or inside headings. Hierarchy comes from two tones: a bright lead sentence followed by a muted continuation. Mono type is for data, timestamps and code.
- **Product rail:** under the home hero, four panels step down like a staircase on wide screens: a dot-matrix events chart, a live event feed that flags one event and explains it, a case checklist and a collector log. All values are synthetic and labelled. The rail updates every 1.8 seconds, has a visible Pause control (WCAG 2.2.2) and stays static when `prefers-reduced-motion` is set.
- **Product tour:** an ARIA tabs pattern (Connect, Review, Follow up) with arrow-key, Home and End support. Connect shows the real collector request with a copy button; the request must match `docs/WEB-APP-INTEGRATION.md`.
- **Logo:** the original lockup with `screen` blending on the dark canvas.
- **Implementation:** public rules live in `src/features/site/site-public.css` under `.site-public`, which only the public build renders; the interactive pieces live in `src/features/site/HomeShowcase.tsx`. The private app keeps `.site-page` and its existing styles. No GSAP on the public site.

## Reference review

Reviewed 12 December 2026:

- [SentinelOne homepage](https://www.sentinelone.com/)
- [SentinelOne platform](https://www.sentinelone.com/platform/)
- [SentinelOne solutions](https://www.sentinelone.com/solutions/)
- [SentinelOne resource center](https://www.sentinelone.com/resources/)

Patterns to learn from:

- A slim editorial strip sits above a clear global navigation. Navigation groups lead to meaningful destinations, and the primary action is easy to find.
- The homepage moves through distinct compositions: animated hero, proof, product explanation, capability tabs, credibility, solutions, recent material, and a final action. Images and real product UI carry much of the story.
- Platform pages show a product visual beside a short explanation, then move into a small number of capabilities, coverage areas, evidence, and a next step.
- Solution pages organize the product around user needs and use human photography to give the technology a real setting.
- Resource pages behave like libraries: the newest or featured item is prominent, followed by browsable content with useful type and topic cues.
- The application screenshot supplied by the owner uses a persistent left navigation, a distinct dashboard workspace, overview tabs, summary measures, and evidence tables. The overview is dense enough for operators while keeping each chart or table’s job clear.

These are composition and navigation references. Recreate the level of finish with Veycord’s assets and honest pilot content; do not reuse SentinelOne copy, logos, product artwork, customer proof, or feature claims.

## Veycord design plan

### Position

Veycord Sentinel is an open-source, South African security workspace for web app teams. The public site should make the product legible and credible. The application should help a non-specialist see what happened, what may need review, and where to go next.

### Palette

| Token | Value | Use |
| --- | --- | --- |
| Night | `#090F17` | Public canvas and application shell |
| Slate | `#111B27` | Content surfaces and workspace panels |
| Line | `#29384A` | Structure, dividers, and table boundaries |
| Paper | `#F3F5F7` | Light editorial surface when a page needs contrast |
| Text | `#F1F4F8` | Primary type on dark |
| Quiet | `#AAB5C4` | Supporting text |
| Signal orange | `#FF6A00` | Veycord actions and brand marker |

In the application, severity uses semantic states: critical red, warning amber, resolved green, informational blue. Orange remains the brand and action color. Pair all colors with text or a symbol.

### Typography

- Use Inter for marketing and product interface text. Use the existing local font setup and do not add a font dependency for a cosmetic change.
- Use JetBrains Mono only for IDs, hashes, query text, timestamps that need precision, and code.
- Keep headings sentence case, with restrained tracking. Use weight and scale to establish hierarchy; do not color one word in every heading.
- Keep paragraphs short and narrow. Each paragraph should answer one question or explain one action.
- Avoid decorative all-caps eyebrows above every section. Use a short category label only when it helps a person orient.

### Layout and hierarchy

**Public home**

```text
announcement / latest briefing
brand + grouped navigation + one primary action
immersive hero: centered claim + two actions | animated Veycord signal atmosphere
wide, clearly temporary workspace placeholder rising into the first screen
open-source / self-hosting proof
product story: one clear workflow with a real interface or diagram
human context: South African origin
current threat briefings
project action + useful footer
```

**Platform and solution pages**

```text
global navigation
short page-specific hero: title + one sentence | page-specific visual
three capabilities or one simple workflow
relevant integration or use case
compact pilot boundary where needed
one clear next action
```

**Resources, company, and technical pages**

- Resources lead with one featured item or a browsable list. Keep date, source, type, and link close to the content.
- Company pages use real project context and licensed, clearly captioned human imagery. Do not invent customers, staff, or testimonials.
- Documentation pages prioritize task navigation, readable line lengths, examples, and copyable commands over campaign decoration.
- Security and roadmap pages state evidence and status plainly. Avoid promotional claims around controls that are still being built.

**Private application**

```text
fixed navigation rail             compact workspace bar
Overview / URL review / Sources    page title + one-line purpose
Events / Findings / Cases          plain-English item needing review
Operations (authorized roles)     source delivery state
                                   compact API-backed counts
                                   activity evidence + open cases
```

Keep the existing task-based navigation and server authorization. Use a quiet canvas, thin dividers, and a few flat surfaces with different jobs. Put unresolved findings and delivery state before analytics. Keep lists and tables easy to scan. Do not add dashboard tabs that duplicate the left navigation.

## Page-specific visual language

- **Home (superseded 2026-12-20 for the public site, see above):** original Veycord charcoal/orange signal landscape, visible but slow GSAP movement, one staggered entrance, and a wide placeholder beneath centered copy. Keep the placeholder typographic and clearly unfinished; do not draw a fake chart, skeleton controls, counts, or findings. Replace it with a real dashboard capture after the app overview is finished.
- **Data pipelines:** show a source, a bounded event path, and a workspace destination. Avoid a generic orbital graphic.
- **Investigations:** show a finding linked to the event evidence and a case record. Avoid abstract network art without labeled meaning.
- **URL review:** depict the URL text being inspected and the explanation returned. Do not portray a safety verdict or external scan.
- **Solutions:** use a human setting with a small number of audience-specific paths. The current pilot’s audiences are web app teams, WordPress operators, and security learners.
- **Threat briefings:** use an editorial report list. Show publisher and date, link to the original, separate reporting from commentary, and state that the pilot is curated rather than live intelligence.
- **Application overview:** lead with “What needs a closer look?” and “Are events arriving?” Counts, lists, and charts must come from the authenticated workspace API. A disconnected state uses one service-key connection panel and a short setup path; never fill the page with fake records or decorative telemetry.

## Motion and interaction

- Superseded 2026-12-20 for the public site (CSS entrance only, see above). Earlier rule: use the existing GSAP dependency only for the public hero’s signal artwork and its first entrance. Keep movement slow and behind readable content, but visible enough to give the hero a cinematic sense of depth.
- Honor `prefers-reduced-motion`. In the private app, GSAP may run one entrance per view load (panels fade in, the activity line draws once, map points scale once) and confirmation after a user action. No looping motion, no counting-up numbers, nothing that implies live data the API did not return. The entrance is skipped under reduced motion and when the person turns on "Reduce animation" in Settings.
- Private console surfaces are flat: 6 px panel corners, 4 px controls, no gradients, glows, inner highlights, pills or coloured accent stripes. Status and severity are coloured text with a small square marker. Orange marks only the primary action and keyboard focus. Panel headings are plain nouns with at most one muted range label and one "All" link; explanatory text belongs on the page that needs it, not under every heading.
- Use movement to explain a relationship or confirm a user action. Avoid repeating fade-and-rise entrances on every section and avoid continuous floating cards.
- Navigation, links, tabs, and controls must be keyboard accessible, visibly focused, and usable on touch screens. Provide a clear mobile navigation drawer.
- Keep loading, disconnected, empty, stale, unavailable, and permission-limited states visible and concise.

## Email

- Every email uses the one layout in `server/identity/email-layout.ts`: flat `#000000` (the logo file has a black background), the wordmark, one heading, one orange button and a line saying why the person got it. Tables and inline styles only, because mail apps drop the rest.
- A short bar above the heading shows the state: orange for account mail, red for down, green for back up, amber for a certificate that ends soon. This is the one exception to the rule against accent bars; the heading always says the same in words.
- Never include text another person typed, such as a name, in mail that can reach an address they chose. It would be sent from our own domain.

## Content and trust

- Say what works now, what the user can do, and what the next action does.
- Label synthetic previews and sample data where they appear. Never imply real telemetry, customer deployments, or current threat exposure without evidence.
- Keep product limits close to the relevant action. Do not turn every section into a disclaimer.
- Do not claim full SIEM parity, automated response, complete website scanning, POPIA compliance, certification, or government approval.
- Preserve the open-source license, self-hosting path, operator-controlled account access, email/MFA gates, and South African origin accurately. Never imply signup is open when the private installation has it disabled.

## Visual quality checks

- Desktop: inspect the hero and at least one full content section, a product page, a resource page, and the application overview.
- Mobile: inspect 390px width for navigation, heading wraps, forms, table scrolling, and any horizontal overflow.
- Check visible focus, keyboard operation, reduced motion, contrast, and loading/empty states on both surfaces.

## Live reference review — SentinelOne (2026-12-12)

The current SentinelOne homepage was reviewed directly for structure and interaction patterns. Its visible flow is: a compact news/utility strip; a separated brand and product navigation bar; a large, short hero claim over animated artwork with two actions and a product image; a trust strip; a numbered product story; a tabbed platform section with a product-specific screenshot; recognition; a differentiated-capabilities section; a strong next-step panel; solution paths with human photography; current reports and blog stories; customer proof; resources; another CTA; then a deep, grouped footer. The top-level navigation opens grouped product menus rather than flattening every destination into one row.

For Veycord, use that editorial pacing and mix of formats across the public pages: one short page claim, clear CTA, a single visual tied to the task, then a few distinct sections with different layout rhythms. The Veycord pilot does not have third-party customer logos, awards, or testimonials to use as trust proof. Replace those patterns with verifiable open-source, self-hosting, product-boundary, South African context, and dated source links. Keep reporting clearly attributed. Do not fill empty proof slots with invented statistics, customers, or dashboard imagery. The homepage dashboard placeholder is intentionally typographic until the actual app overview is ready.

Page craft requirements from the review: the hero should dominate without becoming a paragraph; section backgrounds and spacing should visibly mark changes in topic; product screenshots should be legible and specific to the section; human imagery belongs in audience/story sections and needs accurate captions; report cards should show date, publisher, and original link; and repeated CTAs should have one consistent primary treatment. Motion remains slow, purposeful, and disabled for reduced-motion preferences. This is a dated reference observation, not a claim that Veycord has SentinelOne’s product scope or enterprise evidence.
- Keep content density intentional: one main message per section, varied section layouts, meaningful images, and no repeated three-card grids when another structure fits better.
- Keep generated images in public marketing surfaces only. The private application must render workspace data, not decorative dashboard art.
