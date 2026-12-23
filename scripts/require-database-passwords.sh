#!/usr/bin/env bash
# Makes the production database ask for a password on every network login, including from this server.
# The PostgreSQL image trusts loopback logins by default. With host networking, that covers every program on the server.
# Safe to run again. If any Veycord service cannot sign in with its saved password, the previous settings return.
set -Eeuo pipefail

cd "${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
COMPOSE=(sudo docker compose -f infra/compose.production.yml)
sql() { "${COMPOSE[@]}" exec -T database psql -X -v ON_ERROR_STOP=1 -h /var/run/postgresql -p 54329 -U postgres -d veycord -Atc "$1" < /dev/null; }
open_logins="SELECT count(*) FROM pg_hba_file_rules WHERE type LIKE 'host%' AND auth_method = 'trust'"
network_rules="SELECT count(*) FROM pg_hba_file_rules WHERE type LIKE 'host%'"
broken_rules="SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL"

remaining=$(sql "$open_logins")
done_message="Database logins now need a password. Every service signed in with its own."
if [[ "$remaining" == 0 ]]; then
  # The file alone proves nothing: an earlier run may have stopped halfway. Load it and test the logins again.
  [[ "$(sql "$broken_rules")" == 0 && "$(sql "$network_rules")" != 0 ]] || {
    echo "The database login settings are damaged. A copy may be saved in pg_hba.conf.before-passwords in the database folder." >&2
    exit 1
  }
  done_message="Database logins already need a password. Every service signed in with its own."
fi

changed=0
restore() {
  if (( changed == 1 )); then
    "${COMPOSE[@]}" exec -T database sh -c 'test -s "$PGDATA/pg_hba.conf.before-passwords" && cat "$PGDATA/pg_hba.conf.before-passwords" > "$PGDATA/pg_hba.conf"' < /dev/null && sql 'SELECT pg_reload_conf()' > /dev/null || {
      echo "A check failed and the previous settings could NOT be restored. They are saved in pg_hba.conf.before-passwords in the database folder." >&2
      return
    }
    echo "A check failed, so the previous database login settings were restored. Nothing else was changed." >&2
  fi
}
trap restore EXIT

if [[ "$remaining" != 0 ]]; then
  # Nothing is touched until a complete copy exists.
  "${COMPOSE[@]}" exec -T database sh -c 'cp -p "$PGDATA/pg_hba.conf" "$PGDATA/pg_hba.conf.before-passwords" && cmp -s "$PGDATA/pg_hba.conf" "$PGDATA/pg_hba.conf.before-passwords"' < /dev/null || {
    echo "The current settings could not be copied, so nothing was changed." >&2
    exit 1
  }
  changed=1
  "${COMPOSE[@]}" exec -T database sh -c 'sed -E "/^[[:space:]]*host/ s/[[:space:]]trust[[:space:]]*$/ scram-sha-256/" "$PGDATA/pg_hba.conf.before-passwords" > "$PGDATA/pg_hba.conf"' < /dev/null
  [[ "$(sql "$broken_rules")" == 0 && "$(sql "$open_logins")" == 0 ]]
fi
sql 'SELECT pg_reload_conf()' > /dev/null
sleep 1

# Each service signs in again with the password it already has, and a wrong password must now be refused.
check='const { Client } = require("pg");
(async () => {
  const urls = process.argv.slice(1).map(name => process.env[name]).filter(Boolean);
  if (!urls.length) throw new Error("no database settings");
  for (const url of urls) {
    const client = new Client({ connectionString: url }); await client.connect(); await client.query("SELECT 1"); await client.end();
    const wrong = new URL(url); wrong.password = "wrong";
    const intruder = new Client({ connectionString: wrong.href });
    const refused = await intruder.connect().then(() => false, error => error.code === "28P01");
    await intruder.end().catch(() => {});
    if (!refused) throw new Error("a wrong password was accepted");
  }
})().catch(error => { console.error("Database login check failed:", error.code || error.message); process.exit(1); });'
"${COMPOSE[@]}" exec -T app node -e "$check" DATABASE_URL SENTINEL_AUTH_DATABASE_URL < /dev/null
"${COMPOSE[@]}" --profile operations run --rm -T --entrypoint node operations -e "$check" DATABASE_ADMIN_URL < /dev/null
if [[ -n "$("${COMPOSE[@]}" --profile endpoints ps -q --status running endpoint-receiver 2>/dev/null)" ]]; then
  "${COMPOSE[@]}" --profile endpoints exec -T endpoint-receiver node -e "$check" SENTINEL_ENDPOINT_DATABASE_URL < /dev/null
fi

changed=0
echo "$done_message"
