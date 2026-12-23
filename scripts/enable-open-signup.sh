#!/usr/bin/env bash
# Turns on open sign-up: asks for the keys, restarts the app, and puts the old settings back if anything fails.
set -Eeuo pipefail
cd "${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
COMPOSE=(sudo docker compose -f infra/compose.production.yml)
[[ -f .env.runtime && ! -L .env.runtime ]] || { echo "The runtime settings file is missing; nothing was changed." >&2; exit 1; }
umask 077
sudo -v
previous=.env.runtime.presignup
cp -p .env.runtime "$previous"
done_ok=0
restarted=0
restore() {
  if (( done_ok == 0 )); then
    mv -f "$previous" .env.runtime
    echo "Sign-up was not turned on; the previous settings are back." >&2
    if (( restarted == 1 )); then "${COMPOSE[@]}" up -d app; fi
  else
    rm -f "$previous"
  fi
}
trap restore EXIT
python3 scripts/configure_signup.py .env.runtime
restarted=1
"${COMPOSE[@]}" up -d app
for _ in $(seq 1 30); do
  if curl -fsS --max-time 10 https://app.veycordsentinel.com/api/auth/config 2>/dev/null | python3 -c "import json,sys; c=json.load(sys.stdin)['data']; sys.exit(0 if c['openSignup'] is True and c['turnstileSiteKey'] else 1)" 2>/dev/null; then
    done_ok=1
    echo "Open sign-up is on. Create a test account at https://app.veycordsentinel.com/account?mode=signup to prove that email arrives."
    exit 0
  fi
  sleep 2
done
echo "The app did not come back with sign-up enabled." >&2
exit 1
