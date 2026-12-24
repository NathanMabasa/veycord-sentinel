#!/usr/bin/env bash
# Deletes one account at its owner's request, with every workspace nobody else uses. Run it on the server.
# It shows what would go, and deletes only after the email address is typed again. This cannot be undone.
set -Eeuo pipefail
cd "${VEYCORD_SOURCE_DIR:-$HOME/veycord-trial/source}"
run=(sudo docker compose -f infra/compose.production.yml --profile operations run --rm -T operations run --silent identity:delete)

IFS= read -rp "Email address of the account: " email
request=$(python3 -I -c 'import json, sys; print(json.dumps({"email": sys.stdin.readline().strip()}))' <<< "$email")
sudo -v
preview=$("${run[@]}" <<< "$request" | tail -n 1)
approved=$(python3 -I -c '
import json, sys
plan = json.loads(sys.stdin.read())["workspaces"]
clean = lambda text: "".join(c for c in text if c.isprintable())
print("\nWould be deleted for good: the account, its sign-ins and its bug reports.", file=sys.stderr)
for item in plan:
    if item["deletes"]:
        print("Would be deleted for good: workspace \"{}\" with {} events and {} cases.".format(clean(item["name"]), item["events"], item["cases"]), file=sys.stderr)
    else:
        print("Stays: workspace \"{}\", because {} other people use it.".format(clean(item["name"]), item["members"]), file=sys.stderr)
print(json.dumps([item["workspaceId"] for item in plan if item["deletes"]]))' <<< "$preview")

echo "Encrypted backups keep a copy for about 90 days. Check that the request came from this address before you go on."
IFS= read -rp "Type the email address again to delete, or press Enter to stop: " again
if [[ -z "$again" || "$again" != "$email" ]]; then echo "STOPPED. Nothing was deleted."; exit 0; fi
request=$(python3 -I -c 'import json, sys; print(json.dumps({"email": sys.stdin.readline().strip(), "workspaces": json.loads(sys.stdin.readline())}))' <<< "$email"$'\n'"$approved")
"${run[@]}" -- --apply <<< "$request" > /dev/null
echo "ACCOUNT-DELETED"
