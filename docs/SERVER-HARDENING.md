# VPS hardening runbook (Phase 1)

Operator runbook for the Rackzar VPS that hosts `app.veycordsentinel.com`. **Before pasting anything, replace `OPERATOR` with the name of your own administrator account on the server.** Pasting `AllowUsers OPERATOR` unchanged locks you out. Run each part from an SSH session as that account. Paste the **Check** output into the deployment record; a part is done only when its check passes.

Scope: the host, Docker, SSH, patching, firewall, audit logging and off-server backups. Cloudflare WAF, rate rules and the origin-auth header are Phase 2 (see the end of this file).

Already done on 2026-12-08 (see `RACKZAR-CLOUDFLARE-DEPLOYMENT.md`): SSH key-only login, root login off, UFW active with only SSH allowed. Part 1 re-verifies those rather than redoing them.

## Part 1: verify SSH and the firewall

```bash
sudo sshd -T | grep -E '^(permitrootlogin|passwordauthentication|kbdinteractiveauthentication|pubkeyauthentication|maxauthtries|x11forwarding|allowtcpforwarding|allowagentforwarding) '
```

Expected: `permitrootlogin no`, `passwordauthentication no`, `kbdinteractiveauthentication no`, `pubkeyauthentication yes`. If `maxauthtries`, `x11forwarding`, `allowtcpforwarding` or `allowagentforwarding` are loose, add a drop-in:

```bash
sudo tee /etc/ssh/sshd_config.d/60-veycord.conf >/dev/null <<'EOF'
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
AllowAgentForwarding no
AllowTcpForwarding no
AllowUsers OPERATOR
EOF
sudo sshd -t && sudo systemctl reload ssh
```

Keep your current session open and test a **new** SSH login from your Mac before closing it. A typo in `AllowUsers` locks you out.

Firewall and listening sockets:

```bash
sudo ufw status verbose
sudo ss -tulpn | grep -v '127.0.0.1\|\[::1\]\|127.0.0.53'
```

**Check:** UFW shows `Default: deny (incoming)` and only `22/tcp` allowed. The `ss` output lists only `sshd` (and DHCP/NTP clients if present). Postgres 54329 and the app 8787 must not appear, because they bind to loopback.

Why `ss` and not only UFW: Docker writes its own iptables rules, and a published container port (`ports:`) bypasses UFW. This stack uses host networking with loopback binds. Only the optional uptime checker publishes a port, `127.0.0.1:8789`, which other machines cannot reach. `ss` proves it.

Later option: route SSH through the Cloudflare Tunnel (Cloudflare Access for SSH) and close port 22 entirely. Do it only after a second way in (Rackzar console) is confirmed working.

## Part 2: automatic security updates

```bash
sudo apt-get update && sudo apt-get install -y unattended-upgrades needrestart
sudo dpkg-reconfigure -f noninteractive unattended-upgrades
sudo tee /etc/apt/apt.conf.d/52veycord-upgrades >/dev/null <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "03:30";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
EOF
sudo timedatectl set-timezone Africa/Johannesburg
```

Kernel fixes need a reboot. The app (`restart: unless-stopped`) and `cloudflared` (systemd) come back on their own, so a short 03:30 SAST outage is the trade for not running a known-vulnerable kernel.

**Check:**

```bash
sudo unattended-upgrade --dry-run --debug 2>&1 | grep -E 'Allowed origins|Packages that will be upgraded' | head
systemctl is-enabled unattended-upgrades apt-daily-upgrade.timer
timedatectl | grep -E 'Time zone|synchronized'
```

Expected: the allowed origins include `noble-security`, both units `enabled`, clock `synchronized: yes`.

After the first automatic reboot, confirm the stack recovered: `sudo docker ps --format '{{.Names}} {{.Status}}'` and `systemctl is-active cloudflared`.

The Cloudflare connector comes from its own package source, which the settings above leave out, and it refuses to update itself when it was installed with apt. Give its daily job a command that works:

```bash
bash scripts/tunnel-update.sh --install
bash scripts/job-alerts.sh --install <email> cloudflared-update.service
sudo systemctl start cloudflared-update.service; sudo journalctl -u cloudflared-update -n 20 -o cat | grep TUNNEL
```

Expected: `TUNNEL-UP-TO-DATE` or `TUNNEL-UPDATED`. An update interrupts the site for a few seconds. If the tunnel does not reconnect within a few minutes, the previous program is put back and the job fails, which sends the email.

## Part 3: brute-force noise and audit logging

With key-only SSH, brute force cannot succeed, so this is about log noise and evidence, not a primary control.

```bash
sudo apt-get install -y fail2ban auditd
sudo tee /etc/fail2ban/jail.d/sshd.local >/dev/null <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 4
findtime = 10m
bantime = 1h
EOF
sudo systemctl enable --now fail2ban
```

Audit rules for the files an attacker or a mistake would change:

```bash
sudo tee /etc/audit/rules.d/60-veycord.rules >/dev/null <<'EOF'
-w /etc/ssh/sshd_config -p wa -k sshd
-w /etc/ssh/sshd_config.d/ -p wa -k sshd
-w /etc/sudoers -p wa -k sudo
-w /etc/sudoers.d/ -p wa -k sudo
-w /etc/passwd -p wa -k identity
-w /etc/shadow -p wa -k identity
-w /etc/group -p wa -k identity
-w /etc/docker/ -p wa -k docker
-w /etc/cloudflared/ -p wa -k cloudflared
-w /home/OPERATOR/veycord-trial/source/.env.runtime -p wa -k veycord-secrets
-w /home/OPERATOR/veycord-trial/source/.env.ops -p rwa -k veycord-secrets
EOF
sudo augenrules --load
```

**Check:** `sudo fail2ban-client status sshd` shows the jail; `sudo auditctl -l | wc -l` is at least 11; `sudo ausearch -k veycord-secrets -ts today` returns events after you next open `.env.ops`.

## Part 4: Docker daemon

```bash
sudo tee /etc/docker/daemon.json >/dev/null <<'EOF'
{
  "live-restore": true,
  "no-new-privileges": true,
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" }
}
EOF
sudo systemctl restart docker
```

If `daemon.json` already exists, merge by hand instead of overwriting. `live-restore` keeps containers running during a Docker engine upgrade.

**Check:**

```bash
sudo docker info --format '{{.LiveRestoreEnabled}} {{.SecurityOptions}}'
getent group docker
sudo docker ps --format '{{.Names}} {{.Status}}'
```

Expected: `true`, `OPERATOR` is **not** in the `docker` group (membership is root-equivalent; keep using `sudo docker`), and both containers healthy.

A release that changes the `database` service in `infra/compose.production.yml` restarts the database, so the app answers with errors for a few seconds. The deployment cannot undo that change by itself. If the database does not start, put the previous `infra/compose.production.yml` back from the copy made before the release, then run:

```bash
sudo docker compose -f infra/compose.production.yml up -d --wait database
```

## Part 5: encrypted off-server backups

### Design

| Choice | Picked | Rejected, and why |
|---|---|---|
| Dump | `pg_dump -Fc` inside the database container | The repo's `db:backup` tool needs `pg_dump` on the host and has a 256 MiB cap; the operations image has no client tools |
| Encryption | `age` to a **public** key | A shared password (restic, symmetric) would sit on the VPS, so a VPS compromise could read every old backup |
| Destination | Cloudflare R2 bucket with a bucket lock | A second disk on the same VPS fails with it; an unlocked bucket can be wiped by whoever holds the VPS's write token |
| Schedule | systemd timer, daily 02:00 SAST | cron gives no missed-run catch-up or journal status |

The hosted server uses the same design with `openssl cms` in place of `age`: AES-256-GCM to an RSA public key, a 90-day bucket lock, and a check that downloads each upload and compares it. `scripts/make-backup-key.sh` makes that key and `scripts/restore-drill.sh` practises the restore. The commands below are the `age` version.

The VPS holds only the age public key and an R2 token that can write objects. It cannot decrypt old backups, and the bucket lock stops it deleting them inside the retention window.

Data residency: R2 does not offer a South African location. The archives are encrypted before they leave the VPS, but record the bucket's jurisdiction or location hint and cover cross-border storage (POPIA section 72) in the privacy notice before real user data is stored.

### 5.1 On your Mac: create the key pair

```bash
brew install age
age-keygen -o ~/veycord-backup-key.txt
```

The command prints `Public key: age1...`. Store the whole contents of `~/veycord-backup-key.txt` in your password manager as "Veycord backup private key", confirm you can see it there, then delete the file:

```bash
rm ~/veycord-backup-key.txt
```

Never copy the private key to the VPS.

### 5.2 In Cloudflare: bucket, lock and token

1. R2, Create bucket `veycord-backups`. Record the location or jurisdiction you choose.
2. Bucket, Settings, Bucket lock: add a rule on prefix `daily/` with 30 days retention. Add an object lifecycle rule deleting `daily/` objects after 35 days.
3. R2, Manage API tokens, Create: **Object Read & Write**, scoped to `veycord-backups` only, no expiry or a calendar reminder before expiry. Copy the Access Key ID, Secret Access Key and the account's S3 endpoint (`https://<account-id>.r2.cloudflarestorage.com`). Enter them only in the VPS file in 5.3, never in chat.

### 5.3 On the VPS: install and configure

```bash
sudo apt-get install -y age rclone
sudo install -d -m 0700 /etc/veycord-backup /var/backups/veycord
sudo install -m 0600 /dev/null /etc/veycord-backup/env
sudo nano /etc/veycord-backup/env
```

Contents (replace the placeholders):

```
AGE_RECIPIENT=age1...your-public-key...
RCLONE_CONFIG_R2_TYPE=s3
RCLONE_CONFIG_R2_PROVIDER=Cloudflare
RCLONE_CONFIG_R2_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
RCLONE_CONFIG_R2_ACCESS_KEY_ID=<access-key-id>
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY=<secret-access-key>
RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
```

The backup script:

```bash
sudo tee /usr/local/sbin/veycord-backup >/dev/null <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
umask 077
source_dir=/home/OPERATOR/veycord-trial/source
local_dir=/var/backups/veycord
stamp=$(date -u +%Y%m%dT%H%M%SZ)
dump="$local_dir/veycord-$stamp.dump"
sealed="$dump.age"
trap 'rm -f "$dump"' EXIT

cd "$source_dir"
docker compose -f infra/compose.production.yml exec -T database \
  pg_dump -h /var/run/postgresql -p 54329 -U postgres -d veycord -Fc > "$dump"

[ "$(head -c 5 "$dump")" = "PGDMP" ] || { echo "dump is not a custom-format archive" >&2; exit 1; }
[ "$(stat -c %s "$dump")" -gt 10000 ] || { echo "dump is suspiciously small" >&2; exit 1; }

age -r "$AGE_RECIPIENT" -o "$sealed" "$dump"
rclone copyto "$sealed" "r2:veycord-backups/daily/$(basename "$sealed")" --s3-no-check-bucket
rclone lsf "r2:veycord-backups/daily/$(basename "$sealed")" | grep -q . || { echo "upload not visible in R2" >&2; exit 1; }

find "$local_dir" -name 'veycord-*.dump.age' -mtime +7 -delete
echo "backup ok: $(basename "$sealed") $(stat -c %s "$sealed") bytes"
EOF
sudo chmod 0700 /usr/local/sbin/veycord-backup
```

systemd units:

```bash
sudo tee /etc/systemd/system/veycord-backup.service >/dev/null <<'EOF'
[Unit]
Description=Veycord Sentinel encrypted off-server database backup
After=docker.service network-online.target
Wants=network-online.target

[Service]
Type=oneshot
EnvironmentFile=/etc/veycord-backup/env
ExecStart=/usr/local/sbin/veycord-backup
EOF

sudo tee /etc/systemd/system/veycord-backup.timer >/dev/null <<'EOF'
[Unit]
Description=Daily Veycord backup

[Timer]
OnCalendar=*-*-* 02:00:00
Persistent=true
RandomizedDelaySec=10m

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now veycord-backup.timer
sudo systemctl start veycord-backup.service
```

**Check:**

```bash
systemctl status veycord-backup.service --no-pager | tail -5
sudo bash -c 'set -a; . /etc/veycord-backup/env; rclone lsl r2:veycord-backups/daily/'
systemctl list-timers veycord-backup.timer --no-pager
```

Expected: `backup ok: veycord-<stamp>.dump.age <size> bytes`, the object listed in R2, and a next run time. Then prove the lock holds against the VPS's own token. This command must **fail**:

```bash
sudo bash -c 'set -a; . /etc/veycord-backup/env; rclone deletefile "r2:veycord-backups/daily/$(rclone lsf r2:veycord-backups/daily/ | tail -1)"'
```

If it succeeds, the bucket lock is not applied to `daily/`: fix that before relying on the backups.

### 5.4 Restore drill (on your Mac, monthly and after any schema change)

A backup counts only after it has been restored. This drill never puts the private key on the VPS.

1. Download the newest `daily/*.dump.age` from the R2 dashboard to a new empty folder, for example `~/veycord-drill/`.
2. Paste the private key from your password manager into `~/veycord-drill/key.txt`, then:

```bash
cd ~/veycord-drill && chmod 600 key.txt && age -d -i key.txt -o veycord.dump veycord-*.dump.age && rm key.txt
```

3. Restore into a throwaway Postgres 16 (Docker Desktop shown; any empty Postgres 16 cluster works):

```bash
docker run -d --name veycord-drill -e POSTGRES_PASSWORD=drill -p 127.0.0.1:55432:5432 postgres:16.15-bookworm
```

```bash
sleep 5 && docker exec -i veycord-drill createdb -U postgres veycord && docker exec -i veycord-drill pg_restore -U postgres -d veycord --no-owner --no-acl --exit-on-error < ~/veycord-drill/veycord.dump
```

4. Compare row counts with production. Run this against the drill copy, and the same query on the VPS through `docker compose ... exec -T database psql -h /var/run/postgresql -p 54329 -U postgres -d veycord`:

```bash
docker exec -i veycord-drill psql -U postgres -d veycord -Atc "SELECT 'workspaces', count(*) FROM workspaces UNION ALL SELECT 'memberships', count(*) FROM memberships UNION ALL SELECT 'events', count(*) FROM events UNION ALL SELECT 'findings', count(*) FROM findings UNION ALL SELECT 'cases', count(*) FROM cases UNION ALL SELECT 'audit_entries', count(*) FROM audit_entries UNION ALL SELECT 'identity versions', count(*) FROM sentinel_identity.schema_version"
```

Counts match, allowing for rows written after the dump time.

5. Clean up and record the drill (date, archive name, restore minutes, result) in the deployment record:

```bash
docker rm -f veycord-drill && rm -rf ~/veycord-drill
```

## Part 6: know when it breaks

Minimum before the first user:

- **Uptime:** an external HTTP check on `https://app.veycordsentinel.com/account` every 5 minutes that alerts your phone (Cloudflare Health Checks, or a free external monitor).
- **Failed jobs:** `bash scripts/job-alerts.sh --install <email> veycord-backup.service veycord-cleanup.service`, then `--test`. A heartbeat checked from outside the server is still needed to notice a server that is off.
- **Disk:** `bash scripts/disk-alert.sh --install`, then add `veycord-disk.service` to the job alerts above. It checks every six hours and emails you from 80% on. Postgres stops writing at a full disk.

## Part 7: keep one application from filling the server

Memory and disk are shared by everything on the server, so each application needs its own ceiling.

- **Memory and processes:** every Veycord service has `mem_limit` and `pids_limit` in `infra/compose.production.yml`. With everything switched on, the services that keep running may use 2.5 GB together. Give any other application on the server limits too, and keep the total below the server's memory. `sudo docker stats --no-stream` shows what each uses.
- **Logs:** Veycord services keep at most 50 MB each. The daemon setting in part 4 covers containers that set nothing.
- **Old images:** the deployment script names the running image `veycord-sentinel-app:before-<time>` before each update, keeps the newest three and removes older ones. It does not touch other images.
- **Build cache:** this grows with every build and nothing removes it automatically. It is shared by all applications on the server, and removing it only makes the next build slower. See it with `sudo docker system df`; remove what is older than a week with `sudo docker builder prune --filter until=168h`.
- **Event storage:** each workspace has limits (see [operations](OPERATIONS.md)). They count accepted event data, not disk use, so leave room for indexes and the database's own log.
- **Before a deployment:** the script stops if less than 8 GB is free.
- **Not covered:** a database volume has no size limit of its own, so the disk alert in part 6 is needed. Nothing in the application pauses new workspaces when the disk fills; that is your decision when the alert arrives.

## Done when

- [ ] Part 1: `sshd -T` and `ss` output pasted, new-session login tested
- [ ] Part 2: unattended-upgrades enabled and the stack recovered after one reboot
- [ ] Part 3: fail2ban jail and audit rules loaded
- [ ] Part 4: Docker `live-restore` on, `OPERATOR` not in `docker` group
- [ ] Part 5: one backup in R2, delete refused by the lock, private key only in the password manager
- [ ] Part 5.4: one restore drill passed and recorded
- [ ] Part 6: uptime alert received at least once in a test

## Not covered here (Phase 2)

- Origin-auth secret header from a Cloudflare Transform Rule, checked by the app, so a local process cannot forge `cf-connecting-ip`.
- Cloudflare WAF managed rules, rate rules on `/api/auth/*`, and `security.txt`.
- Full-disk encryption and provider console access review with Rackzar.
