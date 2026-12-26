#!/usr/bin/env bash
# Fails when the disk is too full, so that job-alerts.sh emails the operator while there is still time. Run it on the server.
#   bash scripts/disk-alert.sh            checks now
#   bash scripts/disk-alert.sh --install  checks every six hours
#   bash scripts/disk-alert.sh --remove   stops the checks
set -Eeuo pipefail
most=80
source_dir="${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
[[ "$source_dir" =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "The source folder path has characters a schedule cannot use." >&2; exit 1; }
program=/usr/local/sbin/veycord-disk-alert
unit=/etc/systemd/system/veycord-disk

case "${1:-check}" in
  check)
    # Files and inodes: a disk with no inodes left refuses writes even when it has space.
    for kind in "" i; do
      used="$(df -P"$kind" / | awk 'NR==2 { sub("%", "", $5); print $5 }')"
      # Some file systems have no fixed number of inodes and show a dash.
      [[ "$kind" == i && "$used" == - ]] && continue
      [[ "$used" =~ ^[0-9]+$ ]] || { echo "The disk could not be read." >&2; exit 1; }
      (( used < most )) || { echo "DISK-ALMOST-FULL: $used% used${kind:+ (inodes)}, the limit is $most%." >&2; exit 1; }
      echo "DISK-OK $used%${kind:+ (inodes)}"
    done
    ;;
  --install)
    sudo install -o root -g root -m 0755 "$source_dir/scripts/disk-alert.sh" "$program"
    sudo tee "$unit.service" > /dev/null <<UNIT
[Unit]
Description=Veycord: check that the disk has room

[Service]
Type=oneshot
Environment=HOME=/root
ExecStart=$program
DynamicUser=true
ProtectSystem=strict
NoNewPrivileges=true
UNIT
    sudo tee "$unit.timer" > /dev/null <<'UNIT'
[Unit]
Description=Veycord: disk check

[Timer]
OnBootSec=10min
OnUnitActiveSec=6h

[Install]
WantedBy=timers.target
UNIT
    sudo systemd-analyze verify "$unit.service" "$unit.timer"
    sudo systemctl daemon-reload
    sudo systemctl enable --now veycord-disk.timer
    echo "DISK-CHECK-SCHEDULED. To be emailed: bash scripts/job-alerts.sh --install <email> veycord-disk.service"
    ;;
  --remove)
    sudo systemctl disable --now veycord-disk.timer
    sudo rm -f "$unit.service" "$unit.timer" "$program"
    sudo systemctl daemon-reload
    echo "DISK-CHECK-REMOVED"
    ;;
  *) echo "Use no argument, --install or --remove." >&2; exit 1 ;;
esac
