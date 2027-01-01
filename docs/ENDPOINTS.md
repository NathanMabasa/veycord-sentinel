# Device collection

Status 2026-12-31: off by default. It records which programs start on enrolled computers and raises a finding for eight known warning signs. It cannot stop a program or isolate a computer, and it is not a replacement for antivirus or a commercial EDR product. Administrators manage devices on the **Devices** page of the workspace, or through the API below.

Tested on 2026-12-23 with the official osquery 5.24.1 on macOS 27.2.1, using invented records: enrolment over HTTPS, refusal while pending, delivery after approval, masking and revocation. **Recording real program starts on macOS is not yet proven**: in that test macOS did not grant osquery Full Disk Access, so it saw none. Do not rely on it until you have seen real records arrive.

Only macOS configuration is supplied. Windows and Linux devices can enrol, but no tested configuration exists for them.

## How it works

1. An administrator confirms their authenticator and creates an enrolment code. It works once and expires after an hour.
2. [osquery](https://osquery.io) on the device exchanges the code for its own key.
3. The device appears as **waiting** on the Devices page. Nothing it sends is stored until an administrator approves it.
4. Once approved, it sends program starts every few seconds.

### What each status means

| Status | Meaning |
|---|---|
| Waiting | Enrolled, not approved. Nothing is stored |
| Starting | Approved in the last 10 minutes, no record yet |
| Reporting | A record arrived in the last hour |
| No records | The device connects, but no record arrived in the last hour, it reported that macOS is blocking osquery, or a daily limit is discarding its records |
| Quiet | No contact for an hour. This also happens when a computer sleeps |
| Revoked | Refused until it enrols again |

A warning about Full Disk Access clears only when a program that started after it is recorded, because a device can still be sending older records. Setting `SENTINEL_ENDPOINTS_ENABLED=false` stops new devices from being added; stop the receiver, or revoke devices, to stop recording.

The device's own diagnostic messages are not stored. The receiver looks for one known osquery message, the one about missing Full Disk Access, and keeps only that fact.

osquery is a separate project (Apache-2.0 or GPL-2.0-only) and is not included here. Install an official signed release.

## Findings from devices

| Rule | Looks for | Severity |
|---|---|---|
| VC-DEV-001 | A shell told to download or decode code and run it at once | Medium |
| VC-DEV-002 | A shell connected to a network address | High |
| VC-DEV-003 | A script window that asks for a hidden answer, such as a password | High |
| VC-DEV-004 | The macOS keychain listed or copied | High |
| VC-DEV-005 | Gatekeeper switched off | Medium |
| VC-DEV-006 | The download warning removed from a file | Low |
| VC-DEV-007 | System logs deleted | High |
| VC-DEV-008 | A background program registered from a folder that every program can write to | High |

The rules look at one program start at a time, by its name and command. They were tested with invented records only, never against real attacks or a normal working day, so expect both misses and false alarms. Someone who renames a program, or types `curl ... | sh` into an open terminal, is not noticed: each program then starts on its own. The rules read the command after secrets are masked, and a mask can hide part of it.

An open finding covers the same rule and program on a device for a day, and each rule raises at most 10 findings a day for one device. Viewers can read findings, so a finding names the program but leaves out its command, folder and user. Records that a daily limit discards are not checked. When the workspace has no room for events, the record is kept without a finding, and the workspace is told that it is full.

## If something is broken into

| What is taken over | What the attacker gets | What they do not get |
|---|---|---|
| One device | Can add false records for that device, up to its daily limit | Any other device, any read access, any other workspace |
| The receiver process | Can see and alter incoming records, act with any device key it observes, and raise the findings above for that device. Their text comes from the database | A database login that can read tables; application, email or sign-in secrets |
| The web application's database login | Can read the records it already serves | Existing device keys and codes. It can call the administrator functions for any administrator it names, so it could enrol and approve a false device, which appears in the device list and audit log |
| The whole server | No route to run anything on a device | Devices take their queries from a local file. Remote queries, file collection and configuration from the server are switched off |

A taken-over computer can lie about itself. Treat its records as claims, not proof.

## Limits

| Limit | Value |
|---|---|
| Requests per device | 30 a minute, one at a time |
| Records per device | 20,000 a day |
| Records per workspace | 250,000 a day (parallel devices can pass it by a few batches) |
| Storage per device | Half of the workspace's daily device storage |
| Storage per workspace | A fifth of the workspace's event storage limit a day, at most 200 MiB |
| Batch | 1,024 records, 4 MiB |
| Batches being received at once | 16, at most 4 from one workspace |
| Active or pending devices per workspace | 500 |
| Accepted record age | 7 days |
| Kept for | 14 days, fixed. Older records are never shown; they are deleted when a device next sends, or by the scheduled retention job |

Records over a limit are dropped and counted on the device entry. Requests from unapproved, revoked or rate-limited devices are refused, and the device keeps them for later within its own buffer.

## Personal data and secrets

Command lines can contain names, file paths and secrets. Common secret formats are masked before storage, including named options, URLs, bearer tokens and well-known key formats. This is best effort: a secret typed as an ordinary argument is not recognised. Environment variables are never collected. Viewers can see the device list but not program activity.

Tell people whose computers you monitor what is collected, and check your legal basis first.

## Set up

With the administrator configuration in `.env`, add a separate random `SENTINEL_ENDPOINT_DB_PASSWORD` (43 or more base64url characters), then:

```sh
npm run db:migrate
npm run db:endpoint-setup
```

When upgrading, run both before starting the new receiver. Until then it cannot raise findings, and devices keep sending the same records again.

Create `.env.endpoint` with mode 0600. The receiver refuses to start if it is given application secrets.

```sh
SENTINEL_ENDPOINT_DATABASE_URL=postgresql://sentinel_endpoint:PASSWORD@127.0.0.1:54329/veycord?sslmode=disable
SENTINEL_ALLOW_LOCAL_DATABASE=true
SENTINEL_TLS_CERT_FILE=/path/to/certificate.pem
SENTINEL_TLS_KEY_FILE=/path/to/private-key.pem
```

osquery only connects over HTTPS. Set `SENTINEL_ENDPOINTS_ENABLED=true` in the application runtime file, build, and start both processes:

```sh
npm run build
npm run start:endpoint
```

On the production Compose file, use `docker compose --profile endpoints up -d endpoint-receiver`. Route only `/api/endpoint/v1/` on a separate hostname to port 8788.

### macOS device

`es_process_events` needs osquery to run as root with Full Disk Access. Install it in its normal location, `/opt/osquery`: osquery refuses to run as root from a folder that other accounts can change, because anyone could swap the program. Run it as a system service (`launchctl bootstrap system`), so the access applies to osquery alone and not to a terminal application.

If no records arrive, look for this line in osquery's log. It means Full Disk Access is missing for `/opt/osquery/lib/osquery.app`:

```
Event publisher not enabled: endpointsecurity: EndpointSecurity client lacks user TCC permissions
```

Copy the two files from `infra/endpoint/` to the places osquery's service reads, owned by root and not writable by others:

| File | Copy to |
|---|---|
| `osquery.macos.conf` | `/var/osquery/osquery.conf` |
| `osquery.macos.flags` | `/var/osquery/osquery.flags` |

Create a code on the Devices page and save it on its own in a file that only root can read. Then add these lines to `/var/osquery/osquery.flags`, with your own hostname and paths:

```
--tls_hostname=devices.example.org
--tls_server_certs=/path/to/ca.pem
--enroll_secret_path=/path/to/enrolment-code
--config_path=/var/osquery/osquery.conf
```

Start it with `sudo osqueryctl start`. The device then appears on the Devices page. Delete the code file once it has enrolled.

## API

All under `/api/workspace/v1`, for a signed-in session. Changes need an administrator with an authenticator check in the last five minutes.

| Route | Who | Result |
|---|---|---|
| `GET /endpoints` | Any member | Devices, their condition, last contact, last record and 24-hour record count |
| `GET /endpoints/{id}/processes?from=&to=&limit=&cursor=` | Admin, analyst | Program starts, newest first. Defaults to 24 hours, 50 rows. For the next page, send `page.nextCursor` with the returned `page.from` and `page.to` |
| `POST /endpoints/enrolments` | Admin | A one-time code, shown once |
| `POST /endpoints/{id}/approve` | Admin | Starts storing its records |
| `POST /endpoints/{id}/revoke` | Admin | Refuses the device from its next request. It must enrol again |

## If you suspect the receiver itself

Stop the receiver first. That ends every device connection at once and releases anything it holds in the database. Then change `SENTINEL_ENDPOINT_DB_PASSWORD`, run `npm run db:endpoint-setup`, and revoke any device you do not recognise.

Restoring a backup revokes every device and unused code, so access removed after the backup cannot return.

## Known gaps

- Without a trusted client address header, anyone who can reach the receiver can use up the enrolment allowance and delay new devices. Enrolled devices are not affected.
- The Full Disk Access explanation relies on osquery's exact wording (checked against 5.24.1). If it changes, the device still shows **No records**, without the reason.
- A quiet or silent device is shown on the Devices page and counted in the menu, but nobody is notified.
- The receiver logs when it cannot reach the database; it does not yet record refused enrolments.
- A device that loses its key must be enrolled again by an administrator.
