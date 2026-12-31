#!/usr/bin/env bash
# Keeps the Cloudflare connector (cloudflared) up to date. Every visitor comes through it. Run it on the server.
# The connector refuses to update itself when it was installed with apt, so its daily job uses apt instead.
#   sudo bash scripts/tunnel-update.sh          updates now, and returns to the previous program if the tunnel does not come back
#   bash scripts/tunnel-update.sh --install     does that every day
#   bash scripts/tunnel-update.sh --remove      gives the daily job its original command back
set -Eeuo pipefail
program=/usr/local/sbin/veycord-tunnel-update
connector=/usr/bin/cloudflared
processes=/proc
keep=/var/lib/veycord-tunnel
list=/etc/apt/sources.list.d/cloudflared.list
settings=/etc/systemd/system/cloudflared-update.service.d

version() { dpkg-query -W -f='${Version}' cloudflared; }
process() { systemctl show cloudflared -p MainPID --value; }
# Ready means connected to Cloudflare, not only running. Only a port that the connector itself opened is asked, because
# any program on the server could answer on another one.
ready() {
  local port
  systemctl is-active --quiet cloudflared || return 1
  for port in $(ss -Hltnp | grep -F "pid=$(process)," | awk '{ sub(/.*:/, "", $4); print $4 }'); do
    curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:$port/ready" 2> /dev/null && return 0
  done
  return 1
}
comes_back() {
  timeout 60 systemctl restart cloudflared || true
  for _ in $(seq 1 30); do sleep 2; ready && return 0; done
  return 1
}
runs_old_program() { [[ "$(readlink "$processes/$(process)/exe" || true)" == *"(deleted)" ]]; }
read_versions() { apt-get -q update -o Dir::Etc::sourcelist="$list" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 -o APT::Update::Error-Mode=any; }

case "${1:-update}" in
  update)
    (( EUID == 0 )) || { echo "Run this with sudo." >&2; exit 1; }
    before="$(version)"
    install -d -m 0700 "$keep"
    # The program in use is saved, not the file on disk, which may already be a newer one that was never started.
    if ready; then install -m 0755 "$processes/$(process)/exe" "$keep/cloudflared.previous"; fi
    # Another update may be reading the package lists at the same moment.
    read_versions || { sleep 300; read_versions; }
    NEEDRESTART_SUSPEND=1 DEBIAN_FRONTEND=noninteractive apt-get -qy install --only-upgrade --no-install-recommends -o DPkg::Lock::Timeout=600 cloudflared
    after="$(version)"
    if [[ "$before" == "$after" ]] && ! runs_old_program && ready; then echo "TUNNEL-UP-TO-DATE $after"; exit 0; fi
    if comes_back; then
      if [[ "$before" == "$after" ]]; then echo "TUNNEL-RESTARTED $after"; else echo "TUNNEL-UPDATED $before to $after"; fi
      exit 0
    fi
    if [[ -f "$keep/cloudflared.previous" ]]; then
      echo "The tunnel did not come back with $after. Returning to the last program that was connected." >&2
      # Replaced by a rename, because a program that is running cannot be written to.
      install -m 0755 "$keep/cloudflared.previous" "$connector.previous"
      mv -f "$connector.previous" "$connector"
      if comes_back; then echo "TUNNEL-RETURNED. It stays on that program until a newer version than $after appears." >&2; exit 1; fi
    fi
    echo "TUNNEL-DOWN. Check: sudo journalctl -u cloudflared" >&2
    exit 1
    ;;
  --install)
    systemctl cat cloudflared-update.service cloudflared-update.timer > /dev/null || { echo "The connector's daily update job does not exist. Nothing was changed." >&2; exit 1; }
    [[ -f "$list" ]] && dpkg-query -W cloudflared > /dev/null || { echo "The connector was not installed with apt. Nothing was changed." >&2; exit 1; }
    sudo install -o root -g root -m 0755 "${BASH_SOURCE[0]}" "$program"
    sudo install -d -m 0755 "$settings"
    sudo tee "$settings/veycord.conf" > /dev/null <<UNIT
[Service]
Type=oneshot
ExecStart=
ExecStart=$program
TimeoutStartSec=30min
UNIT
    sudo systemctl daemon-reload
    sudo systemctl enable --now cloudflared-update.timer
    echo "TUNNEL-UPDATES-SCHEDULED. To be emailed when one fails: bash scripts/job-alerts.sh --install <email> cloudflared-update.service"
    ;;
  --remove)
    sudo rm -f "$settings/veycord.conf" "$program"
    sudo systemctl daemon-reload
    echo "TUNNEL-UPDATES-REMOVED"
    ;;
  *) echo "Use no argument, --install or --remove." >&2; exit 1 ;;
esac
