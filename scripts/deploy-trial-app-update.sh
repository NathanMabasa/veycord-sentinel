#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
cd "$ROOT"

COMPOSE=(sudo docker compose -f infra/compose.production.yml)
[[ -f .env.runtime && ! -L .env.runtime && -f .env.ops && ! -L .env.ops ]] || {
  echo "Required runtime/operations environment files are missing; no deployment was run." >&2
  exit 1
}
[[ -f db/migrations/009_workspace_collector_management.sql && -f db/identity/011_attack_origins_and_bug_reports.sql && -f db/migrations/010_event_country.sql && -f db/migrations/011_finding_triage.sql && -f db/migrations/014_uptime.sql && -f db/migrations/015_failed_sign_ins.sql && -f db/migrations/016_fair_limits.sql && -f db/migrations/017_ai.sql && -f db/migrations/018_ingest_audit.sql && -f db/migrations/019_finding_alerts.sql && -f db/migrations/020_key_limit.sql && -f db/identity/014_signup_fairness.sql && -f db/identity/016_account_deletion.sql && -f db/migrations/024_member_joined.sql && -f db/identity/017_join_with_existing_account.sql && -f db/migrations/025_member_left.sql && -f db/migrations/026_weekly_email.sql && -f db/identity/018_leave_workspace.sql ]] || {
  echo "Required application migrations are missing; no deployment was run." >&2
  exit 1
}

umask 077
sudo -v

# PostgreSQL stops accepting writes on a full disk, and a build needs room to work in.
free_gb=$(df -Pk "$ROOT" | awk 'NR == 2 { print int($4 / 1048576) }')
if (( free_gb < 8 )); then
  echo "Only ${free_gb} GB of disk space is free and a deployment needs 8 GB; no deployment was run. See docs/SERVER-HARDENING.md part 7." >&2
  exit 1
fi

# Website checks stay as they are unless VEYCORD_UPTIME=on or off is given.
uptime_url=""
if grep -Eq '^SENTINEL_UPTIME_CHECKER_URL=.+' .env.runtime; then uptime_url=http://127.0.0.1:8789; fi
case "${VEYCORD_UPTIME:-keep}" in
  on) uptime_url=http://127.0.0.1:8789 ;;
  off) uptime_url="" ;;
  keep) ;;
  *) echo "VEYCORD_UPTIME must be on or off; no deployment was run." >&2; exit 1 ;;
esac
# Addresses given by hand are remembered, because the server cannot see a public address that sits in front of it.
saved_addresses="${VEYCORD_SERVER_ADDRESSES:-$(sed -n 's/^VEYCORD_SERVER_ADDRESSES=//p' .env.runtime | tail -n 1)}"
server_addresses="$saved_addresses"
if [[ -n "$uptime_url" && -z "$server_addresses" ]]; then
  server_addresses=$(ip -o addr show scope global | awk '{ sub(/\/.*/, "", $4); print $4 }' | paste -sd, -)
fi
if [[ -n "$uptime_url" ]]; then
  ADDRESSES="$server_addresses" python3 -c 'import ipaddress, os; assert any([ipaddress.ip_address(a.strip()).is_global for a in os.environ["ADDRESSES"].split(",")])' 2>/dev/null || {
    echo "Set VEYCORD_SERVER_ADDRESSES to a comma-separated list of this server's addresses, including a public one; no deployment was run." >&2
    exit 1
  }
  echo "Website checks will never visit this server: $server_addresses"
fi

# Keep a private pre-migration database snapshot on the VPS before changing schema.
backup_dir=.data/backups
install -d -m 700 "$backup_dir"
backup_file="$backup_dir/pre-private-app-update-$(date -u +%Y%m%dT%H%M%SZ).dump"
backup_partial="$backup_file.partial"
if ! "${COMPOSE[@]}" exec -T database pg_dump -h /var/run/postgresql -p 54329 -U postgres -d veycord -Fc > "$backup_partial"; then
  python3 - "$backup_partial" <<'PY'
from pathlib import Path
import sys
Path(sys.argv[1]).unlink(missing_ok=True)
PY
  echo "Database backup failed; migration and app deployment were stopped." >&2
  exit 1
fi
chmod 600 "$backup_partial"
[[ -s "$backup_partial" ]] || {
  python3 - "$backup_partial" <<'PY'
from pathlib import Path
import sys
Path(sys.argv[1]).unlink(missing_ok=True)
PY
  echo "Database backup is empty; migration and app deployment were stopped." >&2
  exit 1
}
# Verify that PostgreSQL can read the archive before migrations begin.
if ! "${COMPOSE[@]}" exec -T database pg_restore --list < "$backup_partial" >/dev/null; then
  python3 - "$backup_partial" <<'PY'
from pathlib import Path
import sys
Path(sys.argv[1]).unlink(missing_ok=True)
PY
  echo "Database backup could not be read; migration and app deployment were stopped." >&2
  exit 1
fi
mv "$backup_partial" "$backup_file"
chmod 600 "$backup_file"
# These plaintext dumps hold identity data; keep only the newest three on the VPS. Off-server copies are the
# encrypted daily backups in docs/SERVER-HARDENING.md.
ls -1t "$backup_dir"/pre-private-app-update-*.dump 2>/dev/null | tail -n +4 | while IFS= read -r old_backup; do
  rm -f -- "$old_backup"
done

# The app only starts on the accounts version it was built for. Remember it, so a failed deployment can return to it.
accounts_sql() { "${COMPOSE[@]}" exec -T database psql -X -v ON_ERROR_STOP=1 -h /var/run/postgresql -p 54329 -U postgres -d veycord -Atc "$1" < /dev/null; }
accounts_version=$(accounts_sql 'SELECT COALESCE(max(version), 0) FROM sentinel_identity.schema_version')
# Versions before 11 cannot be applied twice, so returning to one would block the next deployment.
[[ "$accounts_version" =~ ^[0-9]+$ ]] && (( accounts_version >= 11 )) || { echo "The accounts version could not be read or is older than 11; no migration was run." >&2; exit 1; }
restore_accounts_version() {
  accounts_sql "DELETE FROM sentinel_identity.schema_version WHERE version > $accounts_version" >/dev/null ||
    echo "The accounts version could not be put back to $accounts_version. The previous app will not restart until it is." >&2
}
trap '(( $? == 0 )) || restore_accounts_version' EXIT

# Apply additive telemetry and identity migrations before rebuilding the app.
"${COMPOSE[@]}" --profile operations build operations
"${COMPOSE[@]}" --profile operations run --rm operations run db:migrate
"${COMPOSE[@]}" --profile operations run --rm operations run identity:setup

# Enable collector intake only after the migration succeeds. Preserve all other
# runtime settings and the existing file's permissions. If any later
# step fails, put the previous file back so the next restart keeps intake closed.
runtime_previous=.env.runtime.predeploy
cp -p .env.runtime "$runtime_previous"
deploy_ok=0
app_started=0
rollback_image=""
restore_runtime() {
  if (( deploy_ok == 0 )); then restore_accounts_version; fi
  if (( deploy_ok == 0 )) && [[ -f "$runtime_previous" ]]; then
    mv -f "$runtime_previous" .env.runtime
    echo "Deployment did not complete; the previous runtime settings were restored." >&2
    if (( app_started == 1 )); then
      if [[ -n "$rollback_image" ]]; then sudo docker tag "$rollback_image" veycord-sentinel-app:latest || true; fi
      "${COMPOSE[@]}" up -d app || echo "Restarting the app with the restored settings failed; run: sudo docker compose -f infra/compose.production.yml up -d app" >&2
    fi
  else
    rm -f "$runtime_previous"
  fi
}
trap restore_runtime EXIT
UPTIME_URL="$uptime_url" SAVED_ADDRESSES="$saved_addresses" python3 - <<'PY'
import os
import stat
import tempfile
from pathlib import Path

path = Path('.env.runtime')
metadata = path.stat()
lines = path.read_text().splitlines()
settings = {'SENTINEL_COLLECTOR_ENABLED': 'true', 'SENTINEL_UPTIME_CHECKER_URL': os.environ['UPTIME_URL'], 'VEYCORD_SERVER_ADDRESSES': os.environ['SAVED_ADDRESSES']}
updated = [line for line in lines if line.split('=', 1)[0] not in settings]
updated += [f'{name}={value}' for name, value in settings.items() if value]

fd, temporary = tempfile.mkstemp(prefix='.env.runtime.', dir=str(path.parent))
try:
    os.fchmod(fd, stat.S_IMODE(metadata.st_mode))
    with os.fdopen(fd, 'w') as output:
        output.write('\n'.join(updated) + '\n')
        output.flush()
        os.fsync(output.fileno())
    os.replace(temporary, path)
except BaseException:
    try:
        os.close(fd)
    except OSError:
        pass
    try:
        os.unlink(temporary)
    except FileNotFoundError:
        pass
    raise
PY

# The image that is running now gets a name, so the clean-up below keeps it and a failed deployment can return to it.
running_image=$(sudo docker inspect --format '{{.Image}}' veycord-sentinel-app-1 2>/dev/null || true)
if [[ -n "$running_image" ]]; then
  rollback_image="veycord-sentinel-app:before-$(date -u +%Y%m%dT%H%M%SZ)"
  sudo docker tag "$running_image" "$rollback_image"
fi
"${COMPOSE[@]}" build app
if [[ -n "$uptime_url" ]]; then
  # The checker is a separate container without secrets. It starts first, so the app finds it.
  sudo env VEYCORD_SERVER_ADDRESSES="$server_addresses" docker compose -f infra/compose.production.yml --profile uptime up -d --build --wait --wait-timeout 60 uptime-checker || {
    echo "The uptime checker did not start. The app was not changed, but website checks are paused until this is fixed." >&2
    exit 1
  }
fi
app_started=1
"${COMPOSE[@]}" up -d app

state=""
for _ in $(seq 1 30); do
  state=$(sudo docker inspect --format '{{.State.Health.Status}}' veycord-sentinel-app-1 2>/dev/null || true)
  [[ "$state" == healthy ]] && break
  sleep 2
done
if [[ "$state" != healthy ]]; then
  echo "App health check did not become healthy. Inspect the app service before retrying." >&2
  exit 1
fi

login_status=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 https://app.veycordsentinel.com/account)
# Sign-up must come back exactly as the settings file says: never open by accident, never silently closed.
expected_signup=false
grep -Eq "^SENTINEL_OPEN_SIGNUP=['\"]?true['\"]?$" .env.runtime && expected_signup=true
auth_config=$(curl -sS --max-time 20 https://app.veycordsentinel.com/api/auth/config)
favicon_headers=$(curl -sS -D - -o /dev/null --max-time 20 "https://app.veycordsentinel.com/favicon.svg?deploy_check=$(date +%s)")
favicon_type=$(printf '%s\n' "$favicon_headers" | awk 'tolower($1) == "content-type:" { print tolower($2); exit }')
if [[ "$login_status" != 200 || "$favicon_type" != image/svg+xml* ]] || ! AUTH_CONFIG="$auth_config" EXPECTED_SIGNUP="$expected_signup" python3 - <<'PY'
import json
import os
try:
    config = json.loads(os.environ['AUTH_CONFIG'])['data']
    assert isinstance(config, dict)
    expected = os.environ['EXPECTED_SIGNUP'] == 'true'
    assert config.get('openSignup') is expected
    assert not expected or config.get('turnstileSiteKey')
except (KeyError, TypeError, ValueError, AssertionError):
    raise SystemExit(1)
PY
then
  echo "App is healthy but private auth/login or favicon verification did not pass. Review Tunnel routing and app configuration." >&2
  exit 1
fi

deploy_ok=1
if [[ -z "$uptime_url" ]]; then "${COMPOSE[@]}" --profile uptime rm -sf uptime-checker; fi
# Each deployment leaves an old image behind. Keep the newest three rollback images and remove Veycord's own untagged
# ones. Images that belong to other applications on this server are never touched.
sudo docker images --filter 'reference=veycord-sentinel-app:before-*' --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' | sort -r | tail -n +4 | cut -f2 | while IFS= read -r old_image; do
  sudo docker rmi "$old_image" >/dev/null || true
done
sudo docker image prune -f --filter label=com.docker.compose.project=veycord-sentinel >/dev/null || true
echo "Disk: $(df -h / | awk 'NR == 2 { print $4 " free, " $5 " used" }')"
printf 'Private app deployment healthy. Login HTTP %s; favicon type %s. Private pre-migration backup: %s\n' \
  "$login_status" "$favicon_type" "$backup_file"
echo "Collector intake is enabled with the existing per-credential limits. Open sign-up: $expected_signup. Use synthetic data for the trial."
# Last, and separate from the update itself: if a service cannot sign in with its password, only this step is undone.
VEYCORD_SOURCE_DIR="$ROOT" bash scripts/require-database-passwords.sh || {
  echo "The app was updated, but the step that makes database logins need a password did not finish. Fix the message above and run scripts/require-database-passwords.sh again." >&2
  exit 1
}
