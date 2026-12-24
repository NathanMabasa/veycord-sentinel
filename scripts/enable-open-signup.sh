#!/usr/bin/env bash
# Opens or closes sign-up, restarts the app, and puts the old settings back if anything fails.
#   (no argument)  ask for the keys, then open sign-up
#   on             open sign-up with the keys already on this server
#   off            close sign-up; existing accounts and invitations keep working
set -Eeuo pipefail
mode="${1:-keys}"
case "$mode" in keys|on) expected=True ;; off) expected=False ;; *) echo "Use no argument, on or off." >&2; exit 1 ;; esac
cd "${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
COMPOSE=(sudo docker compose -f infra/compose.production.yml)
[[ -f .env.runtime && ! -L .env.runtime ]] || { echo "The runtime settings file is missing; nothing was changed." >&2; exit 1; }
if [[ "$mode" != off ]]; then
  # People accept these pages when they sign up, so they must be finished first.
  for page in docs/legal/TERMS.md docs/legal/PRIVACY.md; do
    if [[ ! -s "$page" ]] || grep -q 'TO CONFIRM' "$page"; then echo "$page is missing or unfinished; nothing was changed." >&2; exit 1; fi
  done
fi
if [[ "$mode" != off ]] && ! systemctl is-enabled --quiet veycord-cleanup.timer; then
  echo "The nightly clean-up is not installed, and the privacy notice promises it. Run scripts/nightly-cleanup.sh --install first." >&2; exit 1
fi
umask 077
sudo -v
previous=.env.runtime.presignup
cp -p .env.runtime "$previous"
done_ok=0
restarted=0
restore() {
  # A dropped SSH session must not stop the rollback halfway, so failures here (even of echo) are not fatal.
  set +e
  trap '' HUP PIPE
  if (( done_ok == 0 )); then
    mv -f "$previous" .env.runtime
    if (( restarted == 1 )) && ! "${COMPOSE[@]}" up -d app; then
      echo "The old settings are back, but the app did not restart. Run: sudo docker compose -f infra/compose.production.yml up -d app" >&2
    else
      echo "Nothing changed; the previous settings are back." >&2
    fi
  else
    rm -f "$previous"
  fi
}
trap restore EXIT
if [[ "$mode" == keys ]]; then python3 scripts/configure_signup.py .env.runtime; else python3 scripts/configure_signup.py .env.runtime "$mode"; fi
restarted=1
# Closing sign-up is never undone: a failed check must not open it again.
if [[ "$mode" == off ]]; then done_ok=1; fi
"${COMPOSE[@]}" up -d app
for _ in $(seq 1 30); do
  if curl -fsS --max-time 10 https://app.veycordsentinel.com/api/auth/config 2>/dev/null | python3 -c "import json,sys; c=json.load(sys.stdin)['data']; sys.exit(0 if c['openSignup'] is $expected and (c['turnstileSiteKey'] or not $expected) else 1)" 2>/dev/null; then
    done_ok=1
    if [[ "$mode" == off ]]; then echo "SIGNUP-OFF"; exit 0; fi
    echo "SIGNUP-ON"
    echo "Open sign-up is enabled but not proven yet: the email token and site key are only tested by a real sign-up."
    echo "Create a test account now: https://app.veycordsentinel.com/account?mode=signup"
    echo "If no email arrives, close it again with: bash scripts/enable-open-signup.sh off"
    exit 0
  fi
  sleep 2
done
if [[ "$mode" == off ]]; then echo "The settings say closed, but the app did not confirm it. Look at: sudo docker compose -f infra/compose.production.yml logs --tail 50 app" >&2; exit 1; fi
echo "The app did not come back with the new setting." >&2
exit 1
