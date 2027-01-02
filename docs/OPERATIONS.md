# Private workspace operations

2026-10-24. This is a single-operator alpha. Apply migrations before starting the current runtime. Keep the public synthetic demo separate from private data, and do not expose a real-telemetry service before the remaining identity/privacy/operational gates are reviewed.

## Capacity

Default limits per workspace: 100,000 events, 100 MiB of canonical accepted-event JSON bytes, 1,000 cases including closed cases, and 200,000 audit entries. Event bytes are logical input accounting, not PostgreSQL disk usage; findings, indexes, audit, WAL and backups add storage overhead. Monitor actual disk space independently.

Limits are stored on the server in `workspaces`. Requests cannot supply overrides. Ingestion, case mutations and retention serialize writes for a workspace using a PostgreSQL transaction advisory lock, so independent application instances cannot race past quota. Duplicate event IDs within a source/workspace do not consume another event slot. A failed quota or audit write rolls the whole mutation back. The API returns safe `409 QUOTA_EXCEEDED`; reads remain available. When a delivery does not fit, the oldest failed sign-ins make room first: only ones that arrived more than an hour ago and did not lead to a finding or a case. They come from the sending app or, while that holds less than an equal share, from an app that holds more, so one stolen key cannot push out what the other apps recorded. The removal is one audit entry a day for each app, with a running total. Administrators see a warning on the Dashboard and under the bell, and get an email, at 80% full (at most weekly) and when events were refused (at most daily). An email that a daily limit held back is tried again each hour while the problem lasts. Process-local read/write rate limits are separate and do not replace edge abuse controls.

Use the administrator-only CLI from the source checkout:

```sh
npm run db:limits
npm run db:limits -- --max-events 150000 --max-event-bytes 209715200
npm run db:limits -- --max-events 150000 --max-event-bytes 209715200 --apply
```

No arguments shows current settings. Overrides without `--apply` are a dry run. Other supported options are `--max-cases`, `--max-audit-entries` and `--retention-days`. Values are bounded integers; reductions below current usage are refused. An applied change appends a maintenance audit entry; enough audit capacity must exist for that entry. Reducing retention changes eligibility; it never deletes records by itself. Review physical capacity before increasing limits. Do not use ad hoc client-supplied SQL or workspace IDs for administration.

## Retention

```sh
npm run db:retention
npm run db:retention -- --apply
```

Dry run is the default. Each run covers every workspace, including self-service workspaces: those visible to the admin role, those listed in the identity workspace directory, and the optional `SENTINEL_WORKSPACE_ID` from private administrator configuration. Each batch runs in its own transaction with that workspace's context, lock and audit entry; a refusal or failure in one workspace is reported in that workspace's result, does not stop the others, and makes the run exit non-zero. Eligibility uses server `received_at`, with a default 30-day period, so a future or old event timestamp cannot evade or accelerate reception-based retention. Each apply deletes eligible events in batches of 5,000, at most 500,000 per workspace, and cascades their unreferenced findings. Any event linked through a finding to an open **or closed** case is held. Case creation and retention share the workspace lock; referential constraints are additional protection. Apply records cutoff/counts in the audit trail, also when the log is full, because old data must leave on time. It also removes `events.ingested` rows older than the cutoff; every other audit row stays.

Nothing is scheduled until an operator asks for it. On the server, `bash scripts/nightly-cleanup.sh` shows what would be deleted, `--install` schedules an apply every night at 03:00 South African time, and `--remove` stops it. A scheduled apply also removes device process activity past its fixed 14 days. A failed night shows in `systemctl status veycord-cleanup.service`, and `scripts/job-alerts.sh` can email the operator about it (see below). Case-linked evidence, case deletion, audit archival and backup-retention policy require separate decisions; they are not silently erased. Audit growth is capped, and only the delivery counts described above are pruned. Backups may retain deleted records until their own reviewed retention policy expires.

## Audit

`GET /api/private/v1/audit` returns at most 100 recent scoped entries. Successful ingestion, case changes, limit changes and retention applies are recorded transactionally. Each app key has one ingestion row an hour with running totals, and a full log does not stop events from arriving. Entries contain counts, IDs, statuses and change flags; raw events, analyst notes and service keys are not audit details. The runtime role can SELECT/INSERT audit rows and cannot UPDATE/DELETE them. The actor is `operator-service` or `maintenance`, not an individual user identity.

This is append-only protection against runtime edits, not externally anchored tamper proof storage. A database administrator can alter records, and a compromised runtime credential can insert misleading entries. Individual attribution, denied-auth/read/export auditing, external anchoring and an independent log pipeline remain release gates.

## Recovery and runtime credentials

Follow [backup and restore](BACKUP-AND-RESTORE.md). Only restore trusted-source archives into an empty isolated target. Verify restricted runtime access and expected records before switching services. Manual encrypted backups are available. [Server hardening, part 5](SERVER-HARDENING.md) describes nightly off-server copies. Key storage, key rotation and recovery-time commitments remain operator work.

- **Backup key:** run `bash scripts/make-backup-key.sh` on your own computer, never on the server. It finishes only when the passphrase you saved opens the new key. The server gets the public file alone.
- **Restore practice:** run `bash scripts/restore-drill.sh <backup.dump.der> <counts file>` on your own computer once a month and after a schema change. It restores into a temporary database without network access, compares the rows in every table with the counts taken on the server, and deletes the opened copy. The counts file has one `schema.table rows` line for each table.
- **Errors in the log:** a request that fails because of the server writes one line with `"level":"alert"` and the part that failed, such as `workspace.storage_failed`, `collector.request_failed` or `identity.unavailable`. At most one line per part in five minutes, without anything about the request.
- **Failure alerts:** on the server, `bash scripts/job-alerts.sh --install <email> <job.service> ...` emails the operator when one of those jobs fails, and `--test` proves it with a dummy job. It uses the app's own email settings. It cannot report a server that is switched off, a job that never started, or a time when the email service is unavailable.

`npm run config:runtime` writes `.env.runtime` with an explicit allowlist of runtime settings and mode0600, refusing to overwrite an existing file. `npm start` runs compiled JavaScript and reads this file. A dedicated runtime refuses administrative/restore/encryption credentials in its environment. Keep those in separate maintenance processes; the Vite development server is not a production boundary. After a rotation, update the private runtime file and restart deliberately. Never commit either configuration file or a database/key/archive.
