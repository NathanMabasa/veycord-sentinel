#!/usr/bin/env bash
# Proves that an off-server backup can be opened and restored. Run it on your own computer, never on the server.
# It restores into a temporary database that accepts no network connections, then deletes everything it made.
set -Eeuo pipefail
umask 077
export LC_ALL=en_US.UTF-8
backup="$1"
counts="$2"
key_folder="${3:-$HOME/Veycord-backup-key}"
export PATH="/opt/homebrew/opt/postgresql@16/bin:$PATH"
for tool in initdb pg_ctl pg_restore psql openssl; do
  command -v "$tool" >/dev/null || { echo "$tool is missing. Nothing was opened." >&2; exit 1; }
done
for file in "$backup" "$counts" "$key_folder/veycord-backup-public.pem" "$key_folder/veycord-backup-private.pem"; do
  [[ -s "$file" && -r "$file" ]] || { echo "$file is missing or empty. Nothing was opened." >&2; exit 1; }
done

work=$(mktemp -d /tmp/vdrill.XXXXXX)
cleanup() {
  set +e
  trap '' INT TERM HUP PIPE
  [[ ! -f "$work/data/postmaster.pid" ]] || pg_ctl -D "$work/data" -m immediate -w stop >/dev/null 2>&1
  rm -rf "$work"
  if [[ -e "$work" ]]; then echo "Could not delete $work. It holds real data: delete it now." >&2; else echo "TEMPORARY-COPY-DELETED"; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

echo "Type the passphrase of your backup key. It stays hidden."
opened=0
for _ in 1 2 3; do
  if openssl cms -decrypt -binary -inform DER -in "$backup" -recip "$key_folder/veycord-backup-public.pem" \
    -inkey "$key_folder/veycord-backup-private.pem" -out "$work/backup.dump" 2>/dev/null; then opened=1; break; fi
  echo "That did not open the backup. Try again."
done
(( opened == 1 )) || { echo "RESTORE-FAILED: the backup was not opened." >&2; exit 1; }
[[ "$(head -c 5 "$work/backup.dump")" == PGDMP ]] || { echo "RESTORE-FAILED: this is not a database backup." >&2; exit 1; }
echo "OPENED"

initdb -D "$work/data" -U postgres --auth=trust --encoding=UTF8 >/dev/null
pg_ctl -D "$work/data" -w -l "$work/log" -o "-c listen_addresses='' -k $work" start >/dev/null
db() { psql -h "$work" -X -v ON_ERROR_STOP=1 -q "$@"; }
# Anyone who breaks into the server could plant a backup that runs commands while it is restored.
# This login may load data, but it may not run programs or read files on this computer.
db -U postgres -d postgres -c 'CREATE ROLE drill LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB BYPASSRLS' -c 'CREATE DATABASE veycord OWNER drill'
# Access rules name the app's logins, which a backup of one database does not carry.
pg_restore -s -f - "$work/backup.dump" | sed -nE 's/^CREATE POLICY .* TO ([a-z_, ]+)( USING.*| WITH.*|;)$/\1/p' |
  tr ',' '\n' | tr -d ' ' | sort -u | grep -v '^$' > "$work/roles" || true
while read -r role; do db -U postgres -d postgres -c "CREATE ROLE \"$role\""; done < "$work/roles"
pg_restore -h "$work" -U drill -d veycord --no-owner --no-acl --exit-on-error "$work/backup.dump"
echo "RESTORED"

db -U drill -d veycord -AtF ' ' -c "SELECT format('%I.%I', schemaname, tablename), (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', schemaname, tablename), false, true, '')))[1]::text FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1" > "$work/counts"
total=$(wc -l < "$work/counts" | tr -d ' ')
rows=$(awk '{ n += $2 } END { print n + 0 }' "$work/counts")
if diff <(sort "$counts") <(sort "$work/counts") > "$work/different"; then
  echo "RESTORE-OK: all $total tables match the live database, $rows rows in all."
else
  echo "RESTORE-DIFFERENT: $total tables, $rows rows. '<' is live, '>' is the backup:"
  cat "$work/different"
  exit 1
fi
