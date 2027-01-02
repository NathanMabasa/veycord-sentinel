# Private accounts and MFA — development alpha

The private Node installation supports invitation-only signup, college workspaces, memberships/roles, verified TOTP enrollment, one-use recovery-code sign-in, logout, password changes and session revocation. **New signup now requires email confirmation before its invitation grants workspace membership.** The signup page also requires a Cloudflare Turnstile token, which the private Node server validates with Siteverify. Open registration is off unless the operator sets `SENTINEL_OPEN_SIGNUP=true` (see below). The public Cloudflare Worker remains a synthetic demo; this private account flow runs only on the Node/PostgreSQL deployment. This is an invitation-pilot implementation pending provider configuration, deployment and independent security review, not commercial approval.

### Optional open sign-up

Set `SENTINEL_OPEN_SIGNUP=true` in `.env.runtime` to let anyone create an account and a private workspace without an invitation. Startup refuses it unless Cloudflare Email Sending and Turnstile are both configured. Invitations keep working alongside it.

1. The sign-up form asks for a name, a plain email address (forms a mail service could deliver somewhere else, such as `<name@site.com>` or `name@site.com.`, are refused), an optional team name (the page sends "Name's workspace" when it is empty), a password of 14 to 128 characters, acceptance of the current Terms and Privacy notice (`TERMS_VERSION` in `server/identity/terms.ts`) and a Turnstile check.
2. Each new account uses one slot of an installation-wide daily allowance, `SENTINEL_OPEN_SIGNUP_DAILY_LIMIT` (default 50, at most 1,000, counted per UTC day). The limit stays well under the 10,000-account capacity guard that invited and operator accounts share. A slot is charged only after the field checks, the per-client budgets and the Turnstile check pass, and it is given back when the address already had an account. When the allowance is used up, sign-up returns 429 `SIGNUP_LIMIT_REACHED` until the next UTC day. Signing up again before confirming takes no second slot. With `SENTINEL_TRUSTED_IP_HEADER` set, one network may start 10 sign-ups a day (`SIGNUP_NETWORK_LIMIT`); without it that limit cannot apply. Someone with several networks can still use up the day's allowance; watch for `SIGNUP_LIMIT_REACHED` and lower or raise the limit as needed. Accounts made through invitations have their own ceiling: 30 a day for one workspace and 500 for the installation.
3. No workspace exists until the address is confirmed, which takes an eight-digit code sent by email. The code works for 15 minutes and five tries, and only in the browser that signed up (an HttpOnly cookie holds a nonce whose hash is stored with the pending account). The browser keeps that cookie for 24 hours, as long as a waiting account lives. Only a keyed hash of the code is stored. Every refusal gives the same answer, so it does not show which addresses have an account. This stops pre-account takeover: if someone signs up with another person's address, that person cannot hand them a confirmed account unless they give the code away. Confirming the address and creating the workspace, its directory entry and an admin membership happen in one transaction, so if one fails the code can be entered again. A person who wants to confirm on another device signs up again there, which replaces the unconfirmed account. Each code is also bound to the account it was issued for, so replacing an unconfirmed account makes earlier codes useless; the new code arrives once the 5-minute per-address send limit allows it (at most 5 a day). Known gap: someone who keeps re-registering a stranger's address can delay that person's sign-up within those limits. Signing in to an unconfirmed self-service account with its password gets the same answer as a wrong password, and sends a new code if the email limit allows one. **Send a new code** on the sign-up page replaces the code. Invited accounts still get a link, because they choose their password on the page it opens, on any device.
4. Self-service workspaces start with 50,000 events, 50 MiB of event data, 500 cases, 100,000 audit entries and 30-day retention. Raise them per workspace with `npm run db:limits`.
5. Accounts that never confirm are deleted after 24 hours by the periodic sweep, at most 500 per pass. Invited accounts are not affected.
6. Signing up with an address that has a confirmed or invited account returns the same response and cookie as a new sign-up and changes nothing. The owner of a confirmed account gets a "You already have an account" email, at most once an hour. If someone writes that they never made that account, their address was confirmed by somebody else: check that they control the address, then remove the account with `scripts/delete-account.sh`, after which they can sign up. A password reset alone is not enough, because the authenticator belongs to the other person. An invited account that was never confirmed gets no such notice (migration `012`), because nobody has shown that the name on it belongs to the address owner; they can still get a new link from **Send a new link** on the page an expired link opens. Signing up with an address whose self-service account was never confirmed replaces that account, so an unconfirmed squatter cannot hold an address.
7. Confirmation emails, from sign-up, sign-in or resend, are limited to one every 5 minutes and 5 a day per address (keyed by a hash of the address). With five tries per code, that allows at most 25 guesses a day for one address. The limit is per address, not for the whole installation: at the default 50 new accounts a day, someone who fills the whole allowance gets up to 1,250 guesses a day among 100 million codes, which is about a 0.5% chance a year of confirming one address that is not theirs. Refused codes are in the security audit as `email.confirmed` with `success=false`; a steady stream of them is a sign of guessing. Emails never include the name typed at sign-up. Email is sent after the sign-up transaction commits, so a slow mail API does not hold database locks.
8. The accepted Terms version and time stay in `sentinel_identity.open_signups` as consent evidence for as long as the account exists.

The identity runtime role cannot write these tables. Each step runs through a narrow `SECURITY DEFINER` function, and the database checks the session and the invitation itself, so a mistake in the application cannot add someone to a workspace. This does not protect against a compromised runtime: it can change user and session rows and issue invitations, so it could add itself. Known gap: an account confirmed in the moments before its sign-up record is written gets no workspace.

To turn it on, run `bash scripts/enable-open-signup.sh` on the server. With the keys already in `.env.runtime`, add `on`; `off` closes sign-up again and leaves existing accounts and invitations working. Publish the finished pages on `main` first, because the form links to them there. The script refuses to open sign-up while a page in `docs/legal/` still has a `TO CONFIRM` item. Without an argument it asks for the Cloudflare account ID, email token and Turnstile keys (secrets are typed hidden), checks the Turnstile secret with Cloudflare, restarts the app, and puts the old settings back if the app does not return with sign-up enabled. The app deploy script then expects sign-up to match the settings file.

Before enabling it for real users: email to arbitrary addresses needs Cloudflare Workers Paid (3,000 emails a month included, then $0.35 per 1,000, per [Cloudflare's pricing](https://developers.cloudflare.com/email-service/platform/pricing/)); the pages in `docs/legal/` must be complete, and have not been reviewed by a lawyer. Enabling it does not change any other release gate in this document.

### Cloudflare email and signup protection

Email confirmation is disabled for signup until Cloudflare Email Sending and a Turnstile widget are configured. Existing users can still log in while setup is incomplete. The private Node service sends confirmation messages through Cloudflare's Email Sending REST API; it does not need a Hostinger mailbox. Set credentials only in the VPS `.env.runtime` file (mode `0600`). Cloudflare Email Sending is currently beta. On the Workers Free plan with a sending domain, only destination addresses verified in that Cloudflare account can receive mail; sending to arbitrary college users requires Workers Paid. Do not upgrade or change DNS without reviewing the existing mail records and the plan cost.

Set these runtime variables on the VPS after onboarding the sending domain in Cloudflare, creating a least-privilege API token with Email Sending write permission, and creating a Turnstile widget restricted to `app.veycordsentinel.com`:

```dotenv
SENTINEL_CLOUDFLARE_ACCOUNT_ID=your-account-id
SENTINEL_CLOUDFLARE_EMAIL_TOKEN='private-email-sending-token'
SENTINEL_EMAIL_FROM=security@veycordsentinel.com
SENTINEL_TURNSTILE_SITE_KEY='public-site-key'
SENTINEL_TURNSTILE_SECRET='private-secret-key'
```

Use the actual Cloudflare account ID, sender address, and keys; keep the API token and Turnstile secret out of chat, Git, and browser-visible code. Turnstile verification checks server-side success, the hostname and the `signup` action; missing settings block signup. The confirmation link expires after one hour and opens a Veycord page that requires a separate button press, so link preview scanners do not confirm an address just by fetching it. Invitation reservation occurs after account creation; workspace membership is assigned only after confirmation. An invited person gives only a name and email address when they accept the invitation. They choose the password on the confirmation page, on any device, after pressing **Confirm email**. The person who receives the email therefore always sets the password, even if someone else filled in the form; a password sent with an invited sign-up is ignored. A used link cannot set the password again and says so (409 `ALREADY_CONFIRMED`). If the link has expired, **Send a new link** on the same page sends another. Migration `012` also clears the password of every invited account still waiting for confirmation, so people who signed up before the upgrade choose one when they confirm. Expired invites remain unusable and must be reissued by an administrator.

The existing identity schema requires `npm run identity:setup` from the restricted `operations` Compose profile to apply migration 005 before deploying the new app. Back up PostgreSQL first, apply the schema, set these five values, rebuild/restart the app, then verify a new invitation end to end using a Cloudflare-verified destination on the Free plan. Never run identity migrations with the application runtime database role.

## Configure locally

Keep the existing private PostgreSQL setup and separate telemetry runtime role. Use a fresh synthetic database first. Apply `npm run db:bootstrap`, `npm run db:migrate` and the documented workspace seed before identity setup.

Add these server-only settings to your private administrator configuration, using independent generated secrets:

```dotenv
SENTINEL_AUTH_ENABLED=true
SENTINEL_AUTH_ORIGIN=http://127.0.0.1:5173
SENTINEL_AUTH_ALLOW_LOCAL=true
SENTINEL_AUTH_SECRET=replace-with-an-independent-generated-43-character-base64url-secret
SENTINEL_AUTH_RUNTIME_PASSWORD=replace-with-another-generated-43-character-base64url-secret
SENTINEL_AUTH_DATABASE_URL=postgresql://sentinel_identity_app:URL_ENCODED_IDENTITY_PASSWORD@127.0.0.1:54329/veycord?sslmode=disable
```

The origin must exactly match the private browser address. HTTP is accepted only for explicit loopback development. Remote PostgreSQL requires verified TLS (`sslmode=verify-full`); remote app origins require HTTPS. No cloud provisioning is needed for local development. Connection URLs support only `sslmode`; arbitrary driver query overrides (including host/user/TLS/pool options) and duplicates are rejected. Administrator tools additionally set a controlled search path for identity setup. Custom provider parameters need an explicit reviewed implementation.

Stop private app traffic during a schema upgrade and run `npm run db:migrate` and `npm run identity:setup` with administrator configuration. The current migrations add tenant-aware collector credential lookup and the identity schema, including one-time invitations and workspace labels. Later migrations are described below; version 18 is current. Migrations run transactionally and reject unknown/newer or noncontiguous versions. Upgrading existing installations preserves accounts, factors and memberships. A restricted `sentinel_identity_app` role can redeem an emailed invitation and issue a workspace-admin-approved invitation only through narrow security-definer functions; it cannot grant memberships directly or access telemetry. The telemetry role receives schema-name resolution plus read access to only user IDs and names for case attribution/display; it cannot read email, password hashes or MFA secrets. The web process never runs migrations.

### Optional pilot settings

```dotenv
# Reads in-app bug reports. Use the identity user id of the person who runs this installation.
SENTINEL_INSTALLATION_OWNER_ID=replace-with-the-owner-user-id
# Enables the attack origin map. Absolute path to a DB-IP IP to Country Lite CSV (start,end,country).
SENTINEL_GEO_COUNTRY_DB=/srv/veycord/geo/dbip-country-lite.csv
```

Without `SENTINEL_INSTALLATION_OWNER_ID`, bug reports are still accepted but nobody can read them in the app. The owner must pass a fresh authenticator check before the list opens.

To enable the map, download the monthly CSV from https://db-ip.com/db/download/ip-to-country-lite onto the server, check its SHA-256 against the value you record for that release, and keep it outside the repository. The file is read once at start-up in the background (at most 256 MiB and 3,000,000 rows); until it loads, or if it is missing or invalid, events are stored without a country and the map says no lookup is configured. Addresses are never sent to any outside service and only the two-letter country is stored. Show the attribution "IP geolocation by DB-IP" wherever the map is published outside the private app. Refresh the file monthly; country assignments drift.

## Create the first college administrator invitation

Create a private JSON file outside Git with mode0600, at most4KiB:

```json
{"email":"analyst@example.test","name":"Synthetic analyst","password":"REPLACE_WITH_A_UNIQUE_LONG_PASSWORD","role":"admin"}
```

After migrations and private identity configuration are complete, create a private input file outside Git with mode0600, at most4KiB:

```json
{"workspaceName":"Example College","email":"security-admin@example.edu"}
```

Set `SENTINEL_INVITE_FILE` to that file and `SENTINEL_INVITE_OUTPUT` to a new private output-file path, then run:

```sh
umask 077
mkdir -p .data/invitations
printf '%s\n' '{"workspaceName":"Example College","email":"security-admin@example.edu"}' > .data/invitations/college.json
SENTINEL_INVITE_FILE=.data/invitations/college.json \
SENTINEL_INVITE_OUTPUT=.data/invitations/college-link.json \
npm run identity:invite -- create
```

The command creates the college workspace and an admin invitation that expires in seven days. It writes the workspace ID and link only to the exclusive0600 output file; it never prints the token. The link token is in the URL fragment, is email-bound, stored only as a hash, and can be redeemed once. Send it privately to that email address; Veycord does not send email. On acceptance, the admin confirms the email address, chooses a password on the confirmation page and must enroll TOTP before workspace data is available. Delete the input/output files securely after you have delivered the invitation. Revoke unused invitations with `npm run identity:invite -- revoke` using a private input containing the workspace ID and email.

Without `SENTINEL_OPEN_SIGNUP=true` there is no self-service signup: the server checks an unexpired, unused invitation bound to the submitted email before it creates a user row. Invalid invitation attempts are rejected without writing one audit row per request, so unauthenticated requests cannot fill the permanent audit table. Signup and resend require server-validated Turnstile; verified email is required before invite redemption creates workspace membership. TOTP/MFA is required before workspace data access. Provider setup, schema migration, deployment and a live confirmation attempt remain release gates; do not describe the deployed service as email-verified until those gates pass.

Someone who already has an account opens the same link while signed in. The page shows the workspace, who sent the invitation and the role, and asks before anything happens. Joining needs an authenticator or recovery code from the last five minutes, and the invitation must be for the address of that account. Any other link gets one and the same answer. Signing up with an invitation still never says whether an address has an account, so the sign-up page offers **Sign in** to everyone. Changing or removing a person ends the open invitations to them, and someone who stops being an administrator also loses the open invitations they sent. This holds for the Account page and for the operator tool. Joining is written to the workspace log.

Anyone can leave a workspace on the Account page with an authenticator code. The only administrator must first make someone else one, and the only person in a workspace can delete their account instead. Leaving ends the invitations that person sent, and only a new invitation that they accept brings them back. The membership record stays, marked as left, so that deleting the account later still cleans that workspace.

Under **People in this workspace** on the Account page, an administrator sees members and open invitations, changes access, removes a person or cancels an invitation. Each change needs a current authenticator code and is written to the workspace audit log. A removed person loses access on their next request. Nobody can change their own access, so a workspace always keeps an administrator.

After the first college admin enrolls MFA, they can create analyst, viewer, or administrator invitations from Account → Invite a colleague. The generated link is shown once and must be shared out-of-band with the invited person. Accounts can belong to multiple colleges; the workspace selector changes request context only after the server verifies the active membership.

`npm run identity:operator -- provision` remains available for offline installation recovery and bootstrap. It is not the college signup flow.

If an offline, owner-approved account is left unverified while email delivery is unavailable, the local operator may vouch for that specific address after independently confirming it belongs to the account holder:

```sh
npm run identity:operator -- verify-email
```

Use the same private mode-`0600` JSON input containing only `email` as the other identity operator actions. This sets the verified flag, revokes existing sessions and writes an operator audit entry. An invited account verified this way has no usable password yet, so also run `reset-password` (or let the person use **Forgot password?** where email works). Do not use it to confirm an address based only on a signup request or for an identity the operator has not verified out of band. Normal user signup still requires email delivery and Turnstile.

If that verified owner has no workspace membership, use `npm run identity:operator -- grant-owner-access` with the same private email-only input. The action refuses unverified accounts, redeems a still-valid invitation reserved to that user when one exists, or grants admin to the installation's configured workspace. It revokes sessions and audits the change. Reserve this action for the previously approved owner identity; it is not the routine path for other users.

Create a dedicated `.env.runtime` with `npm run config:runtime` only when ready; the command refuses to overwrite an existing file. Review the allowlisted runtime settings. Never give the web process DATABASE_ADMIN_URL, SENTINEL_AUTH_RUNTIME_PASSWORD or SENTINEL_BOOTSTRAP_FILE. Preserve and update existing runtime configuration through your private operational process, not Git or chat.

Start the private app with `npm run dev` for local development, or rebuild with `npm run build` and use `npm start` with the dedicated runtime configuration. Public builds replace dist; rebuild the regular app before private serving.

Open `/workspace` or `/account`. Confirm your password, enter the manual setup key in a TOTP authenticator, save the displayed recovery codes privately, and verify the current code (each code works once). Password-only and unenrolled sessions cannot read telemetry. Setup keys/recovery codes remain in browser memory and are not stored by the UI in localStorage or URLs.

## Permissions and account security

The interactive workspace API selects the configured workspace by default or accepts `x-veycord-workspace-id`; the identity service verifies an active membership and role before the data store adopts that workspace context. PostgreSQL RLS, request budgets, and all workspace-store queries use the verified context. The collector resolves workspace from a globally unique, hashed credential before entering the same context; the request payload cannot choose a workspace. The separate `/api/private/v1` operator key and maintenance CLIs remain bound to their configured workspace. Tenant isolation tests cover membership denial, RLS-backed reads, invitation role assignment, collector routing, and cross-gateway ingestion; this evidence is not a substitute for an independent review of every operation or deployment.

| Role | Workspace access |
|---|---|
| Viewer | Read events, findings, cases and analytics; no case edits, ingestion, operations or audit |
| Analyst | Viewer access plus create/update cases; no ingestion, operations or audit |
| Admin | All currently implemented workspace operations |

`/api/workspace/v1` uses verified cookies, selected-workspace membership checks, and role checks. `/api/private/v1` retains the explicit configured-workspace operator-service key, served only when `SENTINEL_OPERATOR_API_ENABLED=true` (a missing setting keeps it off and returns 404); the accounts API never falls back to that key. The browser never accepts or sends that key: people sign in, and only scripts use the operator API. Case/event mutation audit records actor `user` with identity ID in details using request-local server context; earlier service/maintenance entries retain their provenance.

On the Account page, changing the password and signing out other browsers ask for a current TOTP code in the same form. Password changes revoke other sessions. Sign-out revokes the current session. Server-backed sessions have an8-hour absolute limit and30-minute inactivity limit; metadata and user-driven API activity count as activity. Cookie session caching and trusted-device bypass are disabled. Production cookie/TLS behavior still requires verification on the actual deployment.

### Self-service password reset

When Cloudflare Email Sending and Turnstile are configured, the sign-in page exposes **Forgot password?**. The server validates the `password-reset` Turnstile action, only sends a reset email for an existing confirmed account, and returns the same generic response for unknown and unconfirmed addresses. Reset requests are bounded by the shared authentication budgets plus a separate hashed-address throttle (one message per five minutes and at most five per UTC day). The Better Auth token expires after one hour and is one-use. The reset link carries the token in the URL fragment so it is not sent in HTTP requests or referrers; successful reset revokes every session, writes a security audit entry, and attempts a change-notice email. Recovery is disabled when email or Turnstile is not configured. Configure migration009 before enabling it, then verify a real confirmation, reset, and password-change notice at the deployed HTTPS origin before relying on email recovery. The in-memory/local integration tests do not validate provider delivery, actual mailbox access, or public edge behavior.

For lost MFA, use one saved recovery code at sign-in, then set up a new authenticator under **Authenticator** on the Account page. Both that and new recovery codes need a code from the last five minutes (the sign-in itself counts, so one last recovery code is enough) and the password. The old authenticator works until the new one has shown a right code; then other browsers are signed out and the old recovery codes end. An unfinished change is stored nowhere: the browser holds it encrypted, for that session and ten minutes.

People get an email when someone signs in from a new browser, uses a recovery code, or replaces the codes or the authenticator. It names no place or device. Each account can start ten changes a day and gets at most ten emails a day of each kind. A browser that two accounts share counts as new at each switch, because it remembers one address.

Passwords chosen in the app are compared with the leaked passwords of haveibeenpwned.com. Only the first five characters of the SHA-1 hash leave the server, over HTTPS to `api.pwnedpasswords.com`. If the list cannot be reached within two seconds, the password is accepted. The lookup is Better Auth's own (`better-auth/plugins/haveibeenpwned`); `server/identity/leaked-password.ts` adds the time limit.

For a forgotten password or exhausted recovery codes, the local administrator can use the same protected JSON input with email/password and run:

```sh
npm run identity:operator -- reset-password
```

An explicit `"resetMfa":true` also removes the lost factor and revokes sessions; the user must enroll again before accessing data. Treat this as a privileged recovery procedure with identity verification by the operator. If email delivery is not configured or the account cannot receive mail, use this operator path instead of self-service reset.

To change/revoke membership, use email, role and boolean active in the private input and run `npm run identity:operator -- membership`. This revokes the user's sessions. The operator command refuses to remove or downgrade the last active administrator and rejects missing memberships. Keep a documented recovery operator; a role label alone does not prove a usable recovery path.

### Delete an account

People can do this themselves under **Delete my account** on the Account page. An authenticator code shows which workspaces would go and which stay; the password then deletes exactly that list, in one transaction. The database checks again that the session used its authenticator in the last five minutes. The owner gets an email afterwards. The installation owner, the only administrator of a shared workspace, and members of the installation's own workspace who are alone in it are refused. The button and the server command below use the same database function (`erase_account`, identity migration `016`).

When someone asks by email instead, first check that the request came from the address on the account (reply to that address and wait for an answer). Then run this on the server:

```sh
bash scripts/delete-account.sh
```

It asks for the email address, shows what would go, and deletes only after the address is typed again. The account goes with its sessions, factors, bug reports and pending invitations. A workspace is deleted only when nobody else has access to it. One that others use stays, and the tool refuses if the person is its only administrator, or if the workspace is the one configured for the installation. If the list of workspaces to delete is different from the one in the preview, nothing is deleted. Everything happens in one transaction.

What remains: security audit entries with the random account number (up to 365 days), the same number on cases, notes and log entries in shared workspaces, and backups until they expire. Other workspaces that once invited the address keep the log entry without the address. Keep the request emails: after restoring a backup, repeat every deletion made since that backup.

## Bounds and remaining gates

Wrong passwords are also limited per day: 50 for one email address, whether or not it has an account, and 20 for a signed-in person changing their password, authenticator or account. The right password waits as well once the limit is reached, because a different answer would confirm it. A stranger can use up the 50, so a browser that finished a sign-in with the authenticator holds an HttpOnly cookie that gives it 20 tries of its own, and a password reset by email clears the count. Right passwords are not counted.

Authentication JSON is capped at8KiB. Database-backed budgets fail closed and are counted per database-clock minute for each auth operation. When a trusted client address is configured, each client gets 20 requests per address (IPv6 per /64) and 60 per IPv6 /48; there is no route-wide hard limit, so many attacking networks cannot lock everyone out. Sign-in, sign-up, confirmation resend, and password-reset requests also count per account (a hash of the normalized email): 10 from one client network and 60 from all networks together, so guessing from elsewhere does not lock the owner out and distributed guessing is capped. Reset-email delivery additionally allows one message per five minutes and at most five per UTC day per hashed address. Account budgets are charged only after the client is within its own allowance, so refused requests create no account rows. Without a trusted client address every caller shares a strict 30-per-route limit plus 10 per account, which is the safe default for self-hosted installations without a proxy. Set `SENTINEL_TRUSTED_IP_HEADER=cf-connecting-ip` only when the app listens on loopback and Cloudflare Tunnel is its sole client; startup refuses it together with `SENTINEL_ALLOW_NETWORK_BIND=true`, because a directly reachable origin lets clients forge the header. Any other process on the host can still reach the loopback listener and set the header, so keep the VPS free of untrusted services. Budget keys are SHA-256 hashes, so neither addresses nor emails are stored. Rows older than ten minutes are swept in bounded batches using the `started_at` index. Better Auth's built-in limiter and IP tracking are disabled, so sessions do not record client addresses. Cookie workspace routes use PostgreSQL-backed allowances per selected workspace and verified account:60 reads,10 ingests and10 case writes per database-clock minute. Node instances share the same counters; restarting a process or signing in again does not reset them. Another account has its own allowance. The UI displays the bounded Retry-After wait without automatically retrying writes. Storage failures return503 before a data operation. The separate operator-service API retains its existing process-local limits; anonymous/authentication abuse, concurrency, global deployment capacity and complete service-wide quotas remain open.

Identity tables have closed-lab capacity guards (10,000 users/sessions/verifications/workspaces/invitations;100,000 security audit entries). Reaching a cap fails closed and requires explicit administrator retention/maintenance. The security audit cap is the exception (owner decision, 2026-12-12): when an audit row cannot be written because the cap is reached or the database errors, the request carries on and the server writes one structured alert line to stderr, `{"level":"alert","event":"security_audit.write_failed","action":...,"reason":"capacity"|"error"}`, with no user id, email, address, token or error text. Alert on that event and clear audit capacity promptly, because events are not recorded while it fires. Role denials (`workspace.denied`) are recorded at most once per user per database-clock minute.

Identity migration `010` adds scheduled cleanup. About once a minute the runtime removes sessions that have ended and all but 20 sessions per person, and, in bounded batches, security audit rows older than 365 days, invitations that expired more than a day ago or were redeemed more than 30 days ago, and unconfirmed accounts older than 8 days that have no membership, no pending open sign-up and no live invitation. Confirmed and operator-provisioned accounts are never removed. An invited owner who never confirmed and whose invitation has expired is removed too, so issue a new invitation instead of running `verify-email` on that account. A workspace can hold at most 50 pending invitations (more get 429 `INVITATION_LIMIT`), so one workspace cannot fill the shared invitation cap. Each authenticator code is accepted once per account: signing in twice within the same 30 seconds needs the next code, and a reused code is refused, counts toward the MFA lockout and is recorded as `mfa.code_reused`. Reaching the 50 pending invitation cap is recorded as `signup_invite.limit_reached`. Apply it with `npm run identity:setup` from the `operations` profile after a backup, before deploying the new app.

External audit anchoring, offsite recovery, global abuse/cost controls, full cross-tenant export/deletion/recovery review and independent assessment remain release gates. Do not enable real college telemetry until the actual HTTPS proxy, host isolation, backups, retention, monitoring and incident procedures are verified.

Selection/version evidence: Identity Provider Decision, `docs/audit/identity-selection-dependencies.json`. Current implementation/browser evidence and unfinished checks are tracked in BUILD-BATCH-011.md. No claim of certification or production readiness is made.

## Reproducible verification

Run `npm run build && npm run test:unit`, then `npm run test:identity` with PostgreSQL16 `initdb`/`pg_ctl` on PATH. CI requires the binaries and enables `SENTINEL_BROWSER_AUDIT=true`; install Python Playwright1.60.0 and Chromium for that path. The suite creates and removes its own synthetic cluster and secrets. It never loads the installation's `.env` for child operator commands. No preserved database is reset.

The identity suite covers password-only/profile-flag rejection, actual enrollment/challenge, simultaneous one-use recovery, expired challenges, signed-cookie tampering, role changes/removal, password/session/operator revocation, idle/absolute expiry, concurrent audit attribution, identity ACL/startup negatives, cookie attributes and rejected Origin/body/route inputs. Each scenario resets only limiter tables in its disposable fixture; a separate case asserts exhausted-budget rejection. These resets are not available in application routes.

Collector keys can be issued, safely rotated, and revoked from Account → Your connections by active workspace admins only after a fresh authenticator check. Rotation issues a replacement for the same source and keeps the old key active until the app server has been updated and a replacement event verified; the admin then confirms revocation of the old key with fresh MFA. The application role calls the narrow functions in telemetry migration009; it still cannot directly insert, update, rebind or delete credential rows. The token is returned once and only its SHA-256 digest is stored. The existing 32 lifetime-credential workspace limit includes expired and revoked keys. The receiver and key management both remain unavailable until the operator explicitly sets `SENTINEL_COLLECTOR_ENABLED=true` and applies the telemetry migrations.

Workspace permissions use an explicit read/action allowlist. Percent-encoded path aliases are rejected before Hono routing so route decoding cannot bypass a role check. HTTPS cookie assertions use real handler responses; they do not establish a production proxy/TLS deployment. Readable320px login/workspace/event-card viewport screenshots are recorded in `docs/audit/screenshots/account-*-viewport-320.png` and `account-viewport-320.png`. Browser-only fixture credentials and MFA secrets never enter those screenshots or the public source.

## Workspace budget storage

Migration002 adds `sentinel_identity.workspace_budget`, keyed by server workspace, verified user and one of three fixed operation classes. Each operator-provisioned membership has at most three rows; request/session IDs and client IP headers cannot create arbitrary keys. Deleting a membership cascades its counters. The identity role has SELECT/INSERT/UPDATE on this table; it cannot delete or truncate it. Budgets use a saturating atomic UPSERT and database-clock fixed windows. Boundary bursts can span two windows; this is not a sliding-window or global concurrency limiter. All participating app instances must run compatible code and use the same identity database.

Authentication route budgets remain shared and fail closed. Requests with a session cookie have a per-process limit of 240 a minute for each session and 1,200 for each network, applied before any database query. A sign-in ends after one hour without use or 12 hours in all. Requests a page makes by itself after two quiet minutes carry `x-veycord-background`, which can only withhold the idle extension. Workspace budgets cover `/api/workspace/v1`, not `/api/session/v1`, public fixtures or the operator key API. Do not label this partial resource control as completion of SEN-208C-2. Details and earlier evidence: BUILD-BATCH-012.md. Invitation/tenant-routing evidence is tracked in BUILD-BATCH-013.md.
