# Rackzar VPS and Cloudflare deployment

This runbook supports a closed, operator-only synthetic rehearsal on the owner's current VPS. This is not a public launch or approval to collect real telemetry.

## Current deployment record (2026-12-08)

- Rackzar VPS reinstalled with Ubuntu Server 24.04.5 LTS. Observed capacity: 2 vCPU, 3.8 GiB RAM, 58 GiB root disk.
- Admin SSH key login was verified. UFW is active with inbound SSH allowed. SSH root, password, and keyboard-interactive authentication are disabled; public-key authentication remains enabled.
- Production build passed; the current auth-config change passed 69 unit tests and 27 identity integration tests.
- A 375-file working-tree source snapshot was staged in the private `veycord-admin` home directory. Its SHA-256 is `4d4abd84221212fc8a00e301960ee66507593b4ada8cade89ffbc7653f2a4c3b`. The snapshot excludes Git metadata, environment files, `.data`, build output, and dependency caches. The checkout contains uncommitted changes, so this is a trial snapshot and not a reproducible release artifact.
- Docker Engine 29.1.3 and Compose 2.40.3 are installed. PostgreSQL is healthy on loopback; runtime role, eight database migrations, and identity schema/role are initialized. An email-bound admin invitation was created and its URL remains in a private VPS file. A one-year Cloudflare Origin CA certificate is installed with owner-only file modes and key match verified. The Cloudflare zone is active with existing apex, `www`, mail and policy records preserved; `app` has no DNS record yet. The app is running on loopback and `/` and `/account` return 200 with Origin CA and hostname validation. `cloudflared` and the public route are not configured; off-server backup is still open.

Keep the trial closed to external users and use synthetic data only. Record each subsequent infrastructure change and verify it before opening any public route.

## Recommended layout

For the first controlled college pilot, run the existing Node application and PostgreSQL on the Rackzar Linux VPS. PostgreSQL listens on the VPS loopback interface only; Veycord serves the web app and private API from one origin. The Node app uses a Cloudflare Origin CA certificate; a named Cloudflare Tunnel forwards `app.veycordsentinel.com` to `https://localhost:8787` with hostname and CA verification enabled. The tunnel connector initiates outbound connections, so no inbound app or database port is needed. Keep normal Veycord login and MFA enabled for users. Cloudflare Access is not the user login system for this public signup flow.

PostgreSQL on the same VPS is the quickest start and keeps database traffic local. It is one failure domain, so it does not provide high availability. Backups must be encrypted and copied to separate off-server storage, with restore drills. If the current Rackzar product is shared/cPanel hosting rather than a Linux VPS with root access, it cannot run this stack; provision a Linux VPS first. Before accepting real telemetry, confirm actual storage location, disk encryption, backup retention, account access, and service capacity with Rackzar.

The public Cloudflare Worker remains a synthetic demo. Moving this private Node service into Workers would be a separate port and security review; adding D1 or Hyperdrive alone does not make the Node server, Better Auth and tenant controls run there.

## Server and domain prerequisites

- Linux VPS with root/SSH access, current supported Ubuntu LTS, Docker Engine and the Compose plugin. Do not use the shared hosting/cPanel product for this.
- For the current operator-only, low-volume synthetic rehearsal, the owner elected to use the available 2 vCPU, 4 GB RAM, 58 GB VPS and scale if measured resource use requires it. Monitor memory, disk, database growth and service health; stop the rehearsal if resources approach exhaustion. This constrained trial must remain private and synthetic.
- Before an invited pilot or any real college telemetry, use at least 4 vCPU, 8 GB RAM and 100 GB fast storage as an initial planning baseline, then size from measured event volume, retention, Postgres indexes/WAL and backup requirements. These are operating assumptions, not tested capacity claims. A 200 GB disk may be more comfortable for an invitation pilot, but retention and volume must be measured.
- `veycordsentinel.com` added as an active DNS zone in your Cloudflare account and a named Cloudflare Tunnel. Use `app.veycordsentinel.com` for the application; reserve the apex (`veycordsentinel.com`) and `www` for the public website/demo. Since it was purchased through Hostinger, add the domain to Cloudflare, then set the two nameservers Cloudflare assigns in Hostinger's DNS/nameserver controls. Leave the registration at Hostinger. A temporary Quick Tunnel URL is for previews only; it changes and is not suitable for signup invitations.
- A separately controlled, encrypted off-server backup destination. Do not treat the VPS snapshot or same-disk backup as recovery.
- SSH key access and a named operator who can restore the service. Do not share SSH passwords, Cloudflare tokens, database URLs, MFA codes or invitation links in chat.

Rackzar publicly lists Linux VPS products with root access and South African locations, but the control-panel URL alone does not reveal which service, plan, operating system, region or capacity is assigned to your account. Confirm these in your VPS details.

## Deployment files

The root `Dockerfile` builds the Node distribution and a separate one-off operations image. The production image has a TCP liveness check for its loopback listener. `infra/compose.production.yml` runs PostgreSQL on host networking but binds its port to loopback (`127.0.0.1:54329`), and runs the app over HTTPS on loopback (`127.0.0.1:8787`). The app container runs as the unprivileged Node user, read-only, with all Linux capabilities dropped. Database files live in a named Docker volume. The Cloudflare Tunnel connector should run as a host service and validate the origin certificate and hostname. The app does not trust forwarded-protocol headers to decide whether auth requests are secure. The production Compose file sets `SENTINEL_TRUSTED_IP_HEADER=cf-connecting-ip` so authentication budgets count each client address separately. That trust depends on the loopback-only listener: never publish port 8787 or set `SENTINEL_ALLOW_NETWORK_BIND=true` on this deployment (startup refuses the combination). The generated pilot configuration disables the legacy service-key `/api/private/v1` API and leaves only the membership/MFA-protected workspace routes enabled.

This compose file is Linux-specific because it uses host networking. Do not expose ports 54329 or 8787 on a public interface. The app process receives only runtime credentials; database administrator credentials are confined to a one-off `operations` profile. No database migration or invitation job runs automatically on app startup.

## First deployment sequence

1. Create a dedicated non-root deployment account with SSH-key-only access. Keep system updates and firewall management with the VPS operator. Allow inbound SSH only from trusted administrative addresses where possible; the app and PostgreSQL need no inbound firewall ports when Tunnel is used.
2. Transfer a reviewed source archive or clone the reviewed commit onto the VPS. Verify its commit and run `npm ci`/build checks before deployment. Do not copy local `.env`, `.env.runtime`, `.env.ops`, database files, invitation files, or backups into Git.
3. As the non-root deployment user, generate independent database/runtime credentials and owner-only environment files. The script writes only under `.data/` and creates `.env.ops` plus `.env.runtime` with mode `0600`; it refuses to overwrite existing files and prints no secrets:

   ```sh
   npm run deploy:secrets
   ```

   It creates `.data/secrets/postgres_admin_password`, `.env.ops`, `.env.runtime`, `.data/tls/` and `.data/invitations/`. Secrets use independent URL-safe values. Review that the generated auth origin is `https://app.veycordsentinel.com` without copying file contents into chat. Keep the database admin secret backed up only through the approved secret recovery process. Never replace an initialized database's admin password by editing the Compose secret file alone.
4. Keep `.env.ops` restricted to the deployment operator. It contains the separate admin URL, role passwords, identity secret, app origin and invitation file paths. The deploy helper generated `.env.runtime` separately without database administrator or identity-migration credentials. Both files must use `SENTINEL_AUTH_ORIGIN=https://app.veycordsentinel.com`. `SENTINEL_ALLOW_LOCAL_DATABASE=true` permits only the loopback PostgreSQL connection to use local plaintext; keep `SENTINEL_AUTH_ALLOW_LOCAL=false` so this does not permit HTTP localhost auth origins. Do not pass `.env.ops` to the app container.
5. Start PostgreSQL and apply the schema and restricted roles:

   ```sh
   docker compose -f infra/compose.production.yml up -d database
   VEYCORD_UID="$(id -u)" VEYCORD_GID="$(id -g)" docker compose -f infra/compose.production.yml --profile operations run --rm operations run db:bootstrap
   VEYCORD_UID="$(id -u)" VEYCORD_GID="$(id -g)" docker compose -f infra/compose.production.yml --profile operations run --rm operations run db:migrate
   VEYCORD_UID="$(id -u)" VEYCORD_GID="$(id -g)" docker compose -f infra/compose.production.yml --profile operations run --rm operations run identity:setup
   ```

   Use a fresh database. Do not run `db:seed` for real college data. A synthetic rehearsal may use only the repository's explicit synthetic seed.
6. In Cloudflare, create an Origin CA certificate for `app.veycordsentinel.com`. Save its certificate as `.data/tls/origin.crt` and its private key as `.data/tls/origin.key`; never commit them. The Node container runs as UID 1000, so make the files readable only by that UID: `sudo chown 1000:1000 .data/tls/origin.crt .data/tls/origin.key` and `sudo chmod 0400 .data/tls/origin.crt .data/tls/origin.key`. Install Cloudflare's public Origin CA root bundle on the VPS as `/etc/cloudflared/cloudflare-origin-ca.pem`, readable by the `cloudflared` service account. Keep Tunnel TLS verification enabled and set **Origin Server Name** to `app.veycordsentinel.com` and **CA Pool** to `/etc/cloudflared/cloudflare-origin-ca.pem`. Cloudflare documents that CA Pool is used for private CA origins and that disabling verification accepts any origin certificate; do not disable it.
7. Create the first college admin invitation by writing an email-bound JSON input file with mode `0600` at `.data/invitations/college.json`. The generated pilot settings keep the legacy service-key API disabled (`SENTINEL_OPERATOR_API_ENABLED=false`); college access uses verified account sessions and workspace roles. Then run:

   ```sh
   VEYCORD_UID="$(id -u)" VEYCORD_GID="$(id -g)" docker compose -f infra/compose.production.yml --profile operations run --rm operations run identity:invite -- create
   ```

   The signup URL/token is written only to `.data/invitations/college-link.json`. Keep it private and do not deliver it until the HTTPS hostname and login path have been verified. Never paste it into chat, logs or tickets.
8. Set only `SENTINEL_WORKSPACE_ID` in `.env.runtime` to the `workspaceId` in that private invitation output. Leave the generated credentials intact. `.env.runtime` already contains the required database URLs, API token, app origin, and auth settings. Build and start the app:

   ```sh
   docker compose -f infra/compose.production.yml build app
   docker compose -f infra/compose.production.yml up -d app
   ```
9. In the Cloudflare dashboard, create a named Tunnel, install its connector as a system service on the VPS, and add the public hostname `app.veycordsentinel.com` pointing to `https://localhost:8787`. Under the route's additional TLS settings, set Origin Server Name to `app.veycordsentinel.com`, set CA Pool to the installed Cloudflare Origin CA root certificate, and leave Disable TLS certificate verification off. Store the tunnel credential only on the VPS with owner-only permissions. Do not put it in this Compose file or Git. Avoid caching `/api/*`, `/account`, and authenticated workspace pages; verify cookies and API requests traverse the same hostname.
10. Through the actual HTTPS hostname, have the invited first administrator verify invitation acceptance, TOTP enrollment, login/logout, workspace selection, role denial, and synthetic event ingest/search/case flows. Review rate-limit behavior, safe errors, server firewall, and tunnel status; confirm PostgreSQL is unreachable remotely. Deliver the invitation link privately, and delete the output file after acceptance. No real college telemetry until off-server encrypted backup/restore and the restricted pilot gates pass.

## Operations and upgrades

The VPS is a single point of failure until the database and app are separated and recovery is proven. Monitor free disk, Postgres volume growth, failed sign-ins, tunnel availability, backup age, process restarts, and ingestion limits. Implement and test off-server encrypted PostgreSQL backups before onboarding anyone. Record backup-key custody and restore the backup into an isolated database. Do not include secrets in support bundles or log output.

For an upgrade, stage and inspect the new commit, take and verify a backup, stop app traffic, run migrations with the operations profile, build the runtime image, start it, then verify login and tenant-scoped behavior. Preserve the previous image and database backup for rollback. Schema rollback is not automatic; restore or a reviewed forward migration may be required.

## Trial update status (2026-12-09)

- The Cloudflare static website was manually updated with the current public build. The main-site favicon returned `200 image/svg+xml`, and the advertised WordPress plugin archive returned `200 application/zip`. The homepage links sign-in to `app.veycordsentinel.com`; the sign-in UI links back to the main site.
- The static Worker deployment uses Cloudflare's `single-page-application` not-found handling and `auto-trailing-slash` HTML handling. Direct navigation to `/integrations` was verified after applying the fallback; verify `/product`, `/security`, `/docs`, and `/get-started` after future uploads as well.
- The matching app build, per-source collector management API, and additive migration `009_workspace_collector_management.sql` are synced to the VPS source directory. The running app has **not** been updated yet: its `SENTINEL_COLLECTOR_ENABLED` value remains `false`, and the new migration has not been applied.
- To complete the controlled trial update, the VPS operator must run `bash scripts/deploy-trial-app-update.sh` from the existing SSH session and enter the sudo password privately in that terminal. The script creates a mode-`0600` local database dump before migration, applies the migration, enables collector intake only after migration succeeds, rebuilds/restarts the app, and checks app health, login response, and favicon content type. It does not configure public self-registration or email delivery.
- Signup remains invitation-only. An invitation is bound to an email address and expires, but there is no configured mail provider to prove mailbox ownership. Do not describe this as email-verified signup or enable public registration until delivery, verification, abuse controls, and tests are in place.
- Local checks for this update: production build, public Worker build, unit tests, identity/PostgreSQL integration tests, and production dependency audit passed; `npm audit --omit=dev` reported zero vulnerabilities. Browser-based accessibility testing could not run because Python Playwright is unavailable. Blue Defense/Daybreak scan access was denied for this workspace, so no external scan result or security certification is claimed.
- Keep the trial invitation-only and synthetic. The new backup script saves a pre-migration copy on the same VPS; it is not an off-server backup or a tested recovery plan. Complete encrypted off-server backup and a restore drill before collecting real college telemetry.

## Open launch gates

This bundle does not implement email delivery, automatic cleanup/retention, external audit anchoring, multi-host high availability, complete real-data deletion from backups, measured college-scale ingest, independent cross-tenant security review, or legally reviewed privacy/incident terms. It is a controlled deployment starting point, not a claim that the service is production-ready or 100% secure.
