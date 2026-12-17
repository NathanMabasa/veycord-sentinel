# Veycord Sentinel redesign checklist

Owner direction: use SentinelOne as inspiration for page journeys, visual confidence, and motion while preserving Veycord's own logo, South African pilot context, plain-English method, and honest feature boundaries.

Current sequencing correction (2026-12-12): finish the logged-in application dashboard first; return to the public website checklist afterward. Keep the homepage dashboard visual as a plainly labeled placeholder until the real overview is ready to capture. Do not present made-up activity or counts as product evidence.

## Shared brand foundation

- [x] Review owner-provided Veycord logo and crop the mascot from the wordmark asset.
- [x] Use the cropped Veycord/Sentinel wordmark consistently in public, account, preview, and workspace surfaces; retain the V mark only for favicon, loader, and compact icon contexts.
- [x] Check the cropped wordmark on charcoal at desktop (1440px) and mobile (390px); retain the V mark only in compact/icon contexts.

## Phase 1 — Finish the public website

- [x] Review SentinelOne's public information architecture and current homepage sections as reference evidence.
- [x] Record observed reference patterns and a Veycord-specific visual/page design standard in `DESIGN.md` and the design-system note.
- [x] Create Veycord-specific platform pages for data pipelines, investigations, and URL review.
- [x] Give Solutions, Field notes, and Company distinct editorial layouts instead of the same feature-card template.
- [x] Replace the repeated platform orbit graphic with distinct pipeline, evidence-flow, and URL-review visuals.
- [x] Add a grouped desktop platform/resources menu and retain all destinations in the mobile navigation.
- [x] Add a South African threat-briefings page with dated, attributed report summaries and original publisher links.
- [x] Show the last editorial update and clearly state that the pilot briefings are curated, not a live intelligence feed.
- [x] Generate and optimize original Veycord charcoal/orange hero artwork.
- [x] Elevate the homepage hero with an animated orange signal landscape, layered contours, a stronger product frame, and a clear synthetic-preview disclosure; honor reduced motion.
- [x] Remove the decorative mock chart and skeleton controls from the hero placeholder; reserve the product image for the finished real workspace.
- [x] Complete the homepage story flow: platform, South African pilot, investigations, resources, briefings, CTA, and footer.
- [ ] Confirm public navigation/dropdowns and internal destinations at desktop; confirm all destinations are exposed in the mobile menu.
- [ ] Review wordmark, page spacing, typography, hero image loading, and visible keyboard focus at desktop, tablet, and mobile widths. The desktop hero was visually reviewed after the latest changes; reduced-motion behavior is implemented in both CSS and GSAP.
- [x] Verify featured external source links and report dates; leave no unsupported feature or customer claims.
- [x] Run production build and initial homepage, solutions, and platform route review.
- [ ] Review every remaining public route, dropdown behavior, and 390px mobile dimensions; visual review covered the desktop homepage, Company, threat briefings, plus Solutions, Data pipelines, Field notes, and the private workspace first-run state at desktop/tablet widths. The latest homepage pass also changed workflow and threat-briefing layouts; mobile review is still outstanding.
- [ ] Complete a 390px mobile visual pass and keyboard operation for mobile navigation before marking Phase 1 complete.

## Phase 2 — Redesign the logged-in application dashboard

Phase 1 remains in progress. The homepage hero now uses centered copy, a moving full-bleed signal landscape, and a clearly unfinished wide workspace placeholder without fictional counts. The owner also asked for an immediate app improvement; the disconnected first-run screen now pairs the service-key connection panel with a short setup path. Full app overview redesign and mobile review remain open.

- [x] Audit the overview structure, API reads, workspace scoping, and role-gated operations view. Local browser session did not expose authenticated workspace data, so no real-data rows were fabricated during this design pass.
- [x] Simplify and visually refine the disconnected first-run state; pair the secure service-key form with a short setup path, and do not present disconnected data as empty.
- [x] Lead the first view with unresolved findings and source delivery status; keep the copy plain and link directly to the related views.
- [x] Relate events, findings, cases, and sources; keep API-backed counts compact and make each count open the matching workspace view.
- [x] Preserve disconnected, loading, empty, and failed-request states. Source delivery language remains bounded to its 24-hour observation window.
- [x] Keep counts and lists tied to workspace API responses; the private workspace does not use synthetic preview data.
- [x] Refine the overview around the pilot tasks; future capabilities remain outside the shipped dashboard.
- [x] Make the mobile drawer modal, Escape-dismissible, focus-contained, and scroll-locking; restore focus to its trigger when it closes.
- [ ] Review authenticated desktop and mobile views with an authorized workspace session; verify real findings, delivery states, and cases against their API responses.
- [ ] Verify auth/session redirects, role-based visibility and writes, tenant-bound requests, keyboard behavior, and reduced-motion behavior in the rendered application.
- [x] Run the production build. Keep Phase 2 open until authenticated desktop/mobile review is complete and the pilot flows remain usable.

## Product boundaries

- Use existing GSAP for the homepage motion. Do not import React Bits Pro code without a valid, reviewed license; do not copy their proprietary source or templates. Free components and other libraries still need source/license, maintenance, runtime, accessibility, and bundle review.
- Generated artwork is for public-site decoration only. The application dashboard remains a working interface with actual workspace data.
- The current pilot does not provide full SentinelOne parity, a continuously updated threat-intelligence feed, automatic response, full website scanning, or POPIA certification.
- Keep unreleased capabilities visible on the roadmap without presenting them as shipped.
