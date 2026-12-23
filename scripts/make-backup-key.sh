#!/usr/bin/env bash
# Makes the key pair for off-server backups. Run it on your own computer, never on the server:
# the server gets only the public half, so someone who breaks in there cannot open old backups.
set -Eeuo pipefail
umask 077
folder="${1:-$HOME/Veycord-backup-key}"
private="$folder/veycord-backup-private.pem"
public="$folder/veycord-backup-public.pem"
if [[ -e "$folder" ]]; then
  echo "$folder already exists. Nothing was changed, so an existing key cannot be overwritten." >&2
  exit 1
fi

echo "Choose a passphrase of at least 16 characters. Four or five random words work well."
echo "Save it in your password manager first. Nobody can recover it for you."
IFS= read -rsp "Passphrase (stays hidden): " passphrase; echo
if (( ${#passphrase} < 16 )); then echo "That is shorter than 16 characters. Nothing was made." >&2; exit 1; fi
IFS= read -rsp "The same passphrase again: " again; echo
if [[ "$passphrase" != "$again" ]]; then echo "The two did not match. Nothing was made." >&2; exit 1; fi

mkdir -m 0700 "$folder"
finished=0
cleanup() {
  rm -f "$folder/test.der"
  if (( finished == 0 )); then rm -f "$private" "$public"; rmdir "$folder"; echo "The key was not made." >&2; fi
}
trap cleanup EXIT

# The passphrase goes through a file descriptor, so it never appears in the process list.
# 600,000 rounds make each guess slow if the file is ever stolen; the default is 2,048.
openssl genpkey -quiet -algorithm RSA -pkeyopt rsa_keygen_bits:4096 |
  openssl pkcs8 -topk8 -v2 aes-256-cbc -iter 600000 -passout fd:3 -out "$private" 3< <(printf '%s\n' "$passphrase")
openssl req -x509 -new -key "$private" -passin fd:3 -subj "/CN=Veycord backup $(date -u +%Y-%m-%d)" -days 3650 -out "$public" 3< <(printf '%s\n' "$passphrase")

sample="veycord-$(openssl rand -hex 16)"
printf '%s' "$sample" | openssl cms -encrypt -binary -stream -aes-256-gcm -outform DER -recip "$public" > "$folder/test.der"
unset passphrase again

# A mistake pasted twice matches itself, so the saved copy is what has to open the key.
if pbcopy </dev/null 2>/dev/null; then echo "Your clipboard was cleared."; else echo "Clear your clipboard yourself first."; fi
echo "Now go back to your password manager, copy the saved passphrase again and paste it here."
for _ in 1 2 3; do
  IFS= read -rsp "Saved passphrase (stays hidden): " saved || break; echo
  opened=$(openssl cms -decrypt -binary -inform DER -in "$folder/test.der" -recip "$public" -inkey "$private" -passin fd:3 3< <(printf '%s\n' "$saved") 2>/dev/null) || opened=""
  if [[ "$opened" == "$sample" ]]; then finished=1; break; fi
  echo "That does not open the new key. Check what is saved."
done
(( finished == 1 )) || { echo "The saved passphrase does not open the key, so the key was thrown away." >&2; exit 1; }

echo "KEY-READY: your saved passphrase opens it."
echo "Saved in: $folder"
openssl x509 -in "$public" -noout -fingerprint -sha256
