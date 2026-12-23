#!/usr/bin/env bash
# Deletes events past each workspace's retention period every night. Without an argument it only shows what would go.
#   bash scripts/nightly-cleanup.sh            preview, deletes nothing
#   bash scripts/nightly-cleanup.sh --install  schedule it for 03:00 South African time
#   bash scripts/nightly-cleanup.sh --remove   stop the schedule
set -Eeuo pipefail
source_dir="${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
[[ "$source_dir" =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "The source folder path has characters a schedule cannot use." >&2; exit 1; }
cd "$source_dir"
unit=/etc/systemd/system/veycord-cleanup
run=(docker compose -f infra/compose.production.yml --profile operations run --rm -T operations run --silent db:retention)

case "${1:-preview}" in
  preview)
    sudo "${run[@]}" < /dev/null | python3 -I -c '
import json, sys
run = json.loads(sys.stdin.read().strip().splitlines()[-1])
total = 0
for number, item in enumerate(run["workspaces"], 1):
    if "error" in item:
        print(f"Workspace {number}: could not be checked")
        continue
    total += item["eligibleEvents"]
    print("Workspace {}: {} events older than {} days would be deleted, {} are kept because a case uses them".format(number, item["eligibleEvents"], item["retentionDays"], item["heldEvents"]))
print("Device activity older than 14 days: {} records would be deleted".format(run["eligibleProcessRecords"]))
if run["failedProcessPurges"]:
    print("Device activity could not be counted for {} workspace(s)".format(run["failedProcessPurges"]))
print(f"PREVIEW: {total} events in all. Nothing was deleted.")'
    ;;
  --install)
    sudo tee "$unit.service" > /dev/null <<UNIT
[Unit]
Description=Veycord: delete events past their retention period
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
WorkingDirectory=$source_dir
ExecStart=/usr/bin/${run[*]} -- --apply
TimeoutStartSec=1800
UNIT
    sudo tee "$unit.timer" > /dev/null <<'UNIT'
[Unit]
Description=Veycord: nightly clean-up

[Timer]
OnCalendar=*-*-* 03:00:00 Africa/Johannesburg
RandomizedDelaySec=300

[Install]
WantedBy=timers.target
UNIT
    sudo systemd-analyze verify "$unit.service" "$unit.timer"
    sudo systemctl daemon-reload
    sudo systemctl enable --now veycord-cleanup.timer
    systemctl list-timers veycord-cleanup.timer --no-pager
    echo "CLEANUP-SCHEDULED"
    ;;
  --remove)
    sudo systemctl disable --now veycord-cleanup.timer
    sudo rm -f "$unit.timer" "$unit.service"
    sudo systemctl daemon-reload
    echo "CLEANUP-REMOVED"
    ;;
  *) echo "Use no argument, --install or --remove." >&2; exit 1 ;;
esac
