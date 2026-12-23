#!/usr/bin/env bash
# Emails the operator when a scheduled server job fails. Run it on the server.
#   job-alerts.sh --install you@example.com job.service [job.service ...]
#   job-alerts.sh --test      makes a dummy job fail, which sends one real email
#   job-alerts.sh --remove job.service [job.service ...]
set -Eeuo pipefail
source_dir="${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
[[ "$source_dir" =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "The source folder path has characters a job cannot use." >&2; exit 1; }
program=/usr/local/sbin/veycord-job-alert
unit=/etc/systemd/system/veycord-job-alert@.service
job_pattern='^[A-Za-z0-9@_.-]+\.service$'

case "${1:-}" in
  --install)
    recipient="${2:-}"
    [[ "$recipient" =~ ^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "Give one email address." >&2; exit 1; }
    shift 2
    (( $# > 0 )) || { echo "Name at least one job." >&2; exit 1; }
    for job in "$@"; do
      [[ "$job" =~ $job_pattern ]] || { echo "$job is not a job name." >&2; exit 1; }
      systemctl cat "$job" > /dev/null || { echo "$job does not exist. Nothing was changed." >&2; exit 1; }
    done
    sudo install -o root -g root -m 0755 "$source_dir/scripts/job_alert.py" "$program"
    sudo tee "$unit" > /dev/null <<UNIT
[Unit]
Description=Veycord: email the operator that %i failed
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/bin/python3 -I $program $source_dir/.env.runtime $recipient %i
TimeoutStartSec=15min
PrivateTmp=true
ProtectHome=read-only
ProtectSystem=strict
NoNewPrivileges=true
CapabilityBoundingSet=CAP_DAC_READ_SEARCH
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
UNIT
    for job in "$@"; do
      sudo install -d -m 0755 "/etc/systemd/system/$job.d"
      printf '[Unit]\nOnFailure=veycord-job-alert@%%n.service\n' | sudo tee "/etc/systemd/system/$job.d/failure-alert.conf" > /dev/null
    done
    sudo systemctl daemon-reload
    for job in "$@"; do
      systemctl show "$job" -p OnFailure --value | tr ' ' '\n' | grep -xF "veycord-job-alert@$job.service" > /dev/null || { echo "$job did not pick up the alert." >&2; exit 1; }
      echo "WATCHING $job"
    done
    echo "ALERTS-ON"
    ;;
  --test)
    [[ -f "$unit" ]] || { echo "Install the alerts first." >&2; exit 1; }
    name="veycord-alert-test-$(date +%s).service"
    echo "Making a dummy job fail on purpose."
    sudo systemd-run --quiet --wait --collect --unit "$name" --property "OnFailure=veycord-job-alert@$name.service" /bin/false || true
    for _ in $(seq 1 90); do
      if sudo journalctl -u "veycord-job-alert@$name.service" --no-pager -o cat | grep -F "ALERT-SENT for $name"; then exit 0; fi
      sleep 1
    done
    echo "ALERT-NOT-SENT within 90 seconds. It keeps trying for a few minutes. What it reported so far:" >&2
    sudo journalctl -u "veycord-job-alert@$name.service" --no-pager -o cat | tail -5 >&2
    exit 1
    ;;
  --remove)
    shift
    for job in "$@"; do
      [[ "$job" =~ $job_pattern ]] || { echo "$job is not a job name." >&2; exit 1; }
      sudo rm -f "/etc/systemd/system/$job.d/failure-alert.conf"
    done
    sudo systemctl daemon-reload
    echo "ALERTS-OFF for: $*"
    ;;
  *) echo "Use --install, --test or --remove." >&2; exit 1 ;;
esac
