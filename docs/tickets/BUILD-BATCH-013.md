# BUILD-BATCH-013 — Invitation-only college workspaces

**Status:** implementation complete locally; private deployment and hosted-service approval remain open. **Date:** 2026-12-08.

## Delivered

- Identity schema version4 adds workspace labels, email-bound one-time signup invitations, capacity guards, validation/redemption routines and a workspace-admin invitation routine. The identity runtime cannot directly insert memberships or read telemetry.
- The offline `identity:invite create` command creates a college workspace and initial admin invite, storing the raw link only in a new private0600 output file. `identity:invite revoke` expires an unused invitation. The invite uses a fragment URL, is bound to one email, expires in seven days and is stored by hash.
- The account page accepts invitations, requires authenticator setup before telemetry access, displays permitted colleges, and lets a workspace admin create a teammate link. Veycord does not email links; admins share them privately.
- Authenticated workspace requests use the selected workspace only after server-side membership and role checks. The request-local workspace context drives store query IDs, forced RLS and per-user workspace budgets. The `/api/private/v1` operator-service key remains bound to its configured workspace.
- Collector token hashes are globally unique and resolve to exactly one stored workspace before the ingest store enters RLS context. Offline credential issuance accepts an explicit workspace ID. Event payloads cannot select the tenant.

## Verification

- `npm run build` — passed.
- `npm run test:unit` — 66 passed.
- `npm run test:identity` — 27 passed, including invite CLI file permissions, email binding, one-time redemption, mandatory MFA, admin-only teammate invites, membership authorization and tenant-scoped reads/collector writes.
- `npm run test:db` — 2 passed, including real PostgreSQL collector routing across gateways and tenant data checks.
- `npm run test:recovery` — 2 passed.
- `npm audit --audit-level=high` — 0 vulnerabilities.

## Remaining before real college data

- Upgrade and rehearse migrations on the selected private database; deploy the Node UI/API behind a verified same-origin HTTPS route. The public Cloudflare Worker is still synthetic-only and is not the signup/data backend.
- Verify Cloudflare proxy/Tunnel behavior, cookie attributes, Origin checks, request limits, network/firewall boundaries, secrets, backups, restore and monitoring on the actual host.
- Extend cross-tenant negative testing across all operations, audit, retention, exports, backups, restore and any scheduled work. The current integration suite covers key API and collector paths, not the full hosted service threat surface.
- Add invitation listing/revocation UI, mail delivery (if desired), invite cleanup, public abuse controls, cost budgets, privacy/deletion procedures and an independent security assessment.
- Browser visual acceptance was not run in this batch; previous localhost preview tabs were offline.

No real account, college server, Cloudflare resource or real telemetry was changed by this batch.
