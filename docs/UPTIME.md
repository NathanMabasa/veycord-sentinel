# Website uptime

Status 2026-12-23: off until the person who runs the installation switches it on. It visits the websites a workspace adds and alerts its members when one stops working and when it is back.

## What people see

- **Uptime page:** each website with its state, last check, response time, uptime percentage and the last 30 days (UTC).
- **Bell:** one alert when a website goes down, one when it is back, and one 14 days before a certificate ends. "Read" is per person.
- **Email:** the same alerts go to the workspace's administrators when email is configured (see [identity](IDENTITY.md)). Without email, the bell still works.

A website counts as down after two failed checks in a row, the second a minute after the first. An error status, no answer within 10 seconds, a refused connection and a certificate problem count as failed. The statuses 401, 403, 405 and 429 count as up, because they show a working server that refuses robots.

## Limits

| Limit | Value |
|---|---|
| Websites per workspace | 10 |
| Addresses on one host | 5 per workspace, 25 across the installation |
| How often | Every 5 minutes |
| Visits to one server address | 60 a minute, redirects included. Adding websites may use 20 of them |
| Ports | 80 and 443 |
| Redirects followed | 5 |
| Emailed alerts per day (UTC) | 5 per website, 20 per workspace, 500 across the installation |
| "Back up" email | Always sent if the "down" email was, even past the daily limits |
| Email attempts | 3, over about 11 minutes, only for alerts less than an hour old |
| Kept for | 30 days of daily results, the last 100 outages per website, 90 days of alerts |

## Why the checker is a separate program

Visiting an address that someone typed is risky: a member could try to make the server open its own internal services. This is called [server-side request forgery](https://owasp.org/www-community/attacks/Server_Side_Request_Forgery). So the application never makes these visits.

| If this is broken into | The attacker gets | They do not get |
|---|---|---|
| The checker | Can visit public websites and report false results | Passwords, keys, the database, events, email addresses |
| A member's account | Can read the workspace's list of websites | Internal addresses. Only administrators can add websites |

The checker refuses private, local and reserved addresses and the server's own addresses. It looks up the name once, connects to exactly that address, and repeats the test after every redirect. It returns a result and a status number, never page content.

## Switch it on

On the production Compose file, run the deployment script with `VEYCORD_UPTIME=on`. It works out the server's addresses, starts the checker and connects the application to it. Set `VEYCORD_SERVER_ADDRESSES` yourself if the server sits behind another public address, such as a load balancer. The script remembers it, and stops if the list has no public address. `VEYCORD_UPTIME=off` stops it. Later deployments keep your choice.

For local development:

```sh
npm run build
SENTINEL_UPTIME_BLOCKED_ADDRESSES=none node build/server/uptime-node.js
```

Then start the application with `SENTINEL_UPTIME_CHECKER_URL=http://127.0.0.1:8790`.

## API

All under `/api/workspace/v1`, for a signed-in session.

| Route | Who | Result |
|---|---|---|
| `GET /uptime` | Any member | Websites, daily results, outages and alerts |
| `POST /uptime/monitors` with `{"url": "https://example.com"}` | Admin | Adds a website |
| `DELETE /uptime/monitors/{id}` | Admin | Removes it with its history |
| `POST /uptime/alerts/read` with `{"newest": "<alert id>"}` | Any member | Marks that alert and older ones as read for that person |

## Known gaps

- Checks run from the same server as the application. If that server or its connection is down, nobody is alerted. Use an outside monitor for Veycord itself.
- One location. A website that is only unreachable from another country looks fine here.
- One workspace gets at most 15 visits a minute to one server address, and each workspace gets its first 5 alert emails of the day (up to 1,500 for the installation), one complete check of an address each minute (up to 240 visits in all), and one page of any website.
- More than 60 visits a minute to one server address leave some checks without an answer. The page shows such a website as out of date after 15 minutes, and the operator log records it.
- Daily email limits count alerts, and each alert goes to every administrator of that workspace.
- A page that loads but shows the wrong content counts as up.
- Certificates issued for less than 14 days cause a warning at every renewal.
- If an email reaches some administrators but not others after a second try, the rest are not tried again. The bell shows the alert to everyone, and the operator log records it.
