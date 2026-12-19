# Build batch 014 — Rackzar and Cloudflare pilot deployment kit

**Status:** closed synthetic trial in progress. PostgreSQL and the app are running on loopback; schemas, restricted roles, and the first admin invitation are prepared. Local HTTPS checks pass with Origin CA validation. The Cloudflare Tunnel route is not yet live.

## Owner-selected direction

- Rackzar Linux VPS runs Node and PostgreSQL for the initial operator-hosted pilot.
- PostgreSQL is bound to host loopback; Cloudflare Tunnel publishes `app.veycordsentinel.com` to the loopback app listener.
- Hostinger remains the registrar for `veycordsentinel.com`; DNS will be delegated to Cloudflare. Apex/`www` remain separate from the private app origin.
- Use synthetic data until deployment, backup/restore, privacy, operations, and independent review gates are evidenced.

## Prepared locally

- Multi-stage `Dockerfile`: production app image with production dependencies and separate one-off operations image.
- `infra/compose.production.yml`: loopback-only HTTPS app/PostgreSQL listeners, Cloudflare Origin CA mount, persistent Postgres volume, health-gated startup, runtime/admin environment separation, read-only unprivileged app container, and privileged operations profile.
- `npm run deploy:secrets`: generates unique database/app/identity credentials and owner-only `.env.ops`, `.env.runtime`, and admin-secret files. It refuses overwrite and emits no secret values.
- Generated pilot config disables the legacy service-key operator API, keeping user access on the MFA and membership checked workspace API.
- `docs/RACKZAR-CLOUDFLARE-DEPLOYMENT.md`: first synthetic deployment and operator runbook.

## Remote work completed (2026-12-08)

- Reinstalled Ubuntu 24.04.5 VPS verified at 2 vCPU, 3.8 GiB RAM, 58 GiB root disk.
- Verified admin SSH public-key access; enabled UFW with SSH allowed; disabled SSH root, password and keyboard-interactive authentication. A fresh admin key login succeeded after reloading SSH.
- Staged a 375-file working-tree snapshot in the private admin home. SHA-256: `4d4abd84221212fc8a00e301960ee66507593b4ada8cade89ffbc7653f2a4c3b`. The source checkout is not committed; treat this as a trial snapshot only.
- Installed Ubuntu Docker Engine 29.1.3 and Compose 2.40.3. Database bootstrap, eight migrations, identity setup, and email-bound invitation creation succeeded. The app container is up; local HTTPS requests to `/` and `/account` returned 200 with CA and hostname validation. The auth config fix passed 69 unit tests, 27 identity integration tests and production build.
- A one-year Origin CA certificate for `app.veycordsentinel.com` was issued with a server-generated key, key match verified, and files installed owner-only. The Cloudflare zone is active; existing DNS records remain; the app hostname has no record.
- cloudflared is not installed and no public app route or real telemetry is enabled.

## Acceptance evidence still needed

- [ ] Verify Rackzar VPS type, OS, region, CPU/RAM/storage, disk capacity, and SSH-key access.
- [ ] Install Docker Engine and Compose plugin using Ubuntu packages; verify daemon and compose versions without granting the deployment account membership in the root-equivalent `docker` group.
- [ ] Add the Hostinger domain to Cloudflare, update nameservers, and wait for an active zone.
- [ ] Build the exact reviewed commit on the VPS and complete schema/identity setup.
- [ ] Install a named Cloudflare Tunnel and verify origin is not reachable through public IP/ports.
- [ ] Verify HTTPS auth/session/MFA/invitation behavior through `app.veycordsentinel.com`.
- [ ] Configure encrypted off-server backups and complete an isolated restore.
- [ ] Review tenant boundaries, data lifecycle/privacy, resource limits, monitoring, and incident/recovery procedures before college telemetry.

This batch is not a deployment, a real-data launch approval, or a production-readiness claim. The managed Cloudflare Worker remains synthetic.
