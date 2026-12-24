# Veycord Sentinel

[![Verify Sentinel](https://github.com/NathanMabasa/veycord-sentinel/actions/workflows/verify.yml/badge.svg)](https://github.com/NathanMabasa/veycord-sentinel/actions/workflows/verify.yml)

Security monitoring for small teams and the apps they build. Your app sends a few chosen security events, Veycord checks them against a small set of rules, and you investigate what it finds in one place.

It is alpha software made by one developer. Do not rely on it as your only security control.

![Veycord dashboard showing findings, events and sources, filled with invented data](docs/brand/readme-dashboard.png)

[Website](https://veycordsentinel.com) | [Set up your own copy](docs/PRIVATE-WORKSPACE.md) | [Send events from your app](docs/WEB-APP-INTEGRATION.md) | [Report a security problem](SECURITY.md)

## What it does

- **Events.** Collects events from your apps over HTTPS, with one key per app. Helpers for Express, Next.js, Laravel and WordPress are in [`integrations/`](integrations).
- **Findings.** Checks each event against [experimental rules](docs/DETECTION-RULES.md), such as repeated failed sign-ins, and explains why each one matched.
- **Cases and reports.** Keeps notes and evidence together, with reports you can print or export.
- **Uptime.** Checks that your websites answer and warns you before a certificate expires. See [uptime monitoring](docs/UPTIME.md).
- **Devices.** Shows program activity from Macs you enrol, using osquery. This part is early and off by default. See [devices](docs/ENDPOINTS.md).
- **Teams.** Separate workspaces, admin, analyst and viewer roles, and an authenticator code for every account.

AI explanations are part of the hosted pilot. This repository has the app side, including the masking and checks applied before anything is sent, but not the hosted AI service. The feature stays off unless you connect a service of your own.

## Run it on your computer

You need Node.js 22 or later.

```sh
npm ci
npm run dev:public
```

Open http://localhost:5174. This shows the website and a sample API filled with invented data. It stores nothing on a server.

For real accounts and storage you also need PostgreSQL 16. Follow [private workspace setup](docs/PRIVATE-WORKSPACE.md), then [accounts and authenticator codes](docs/IDENTITY.md). Before putting it on the internet, read [server hardening](docs/SERVER-HARDENING.md) and [backup and restore](docs/BACKUP-AND-RESTORE.md).

## How it is protected

- PostgreSQL row-level security keeps each workspace apart, as well as the checks in the application.
- Accounts and security events use separate database logins. The events login cannot read email addresses, passwords, sessions or authenticator secrets, and the accounts login cannot read events.
- A connection key can only add events for its own app. It cannot read anything.
- Uptime checks run as a separate service and refuse private and internal addresses.
- Event content is treated as untrusted data and is never run.

[`tests/break-in.test.ts`](tests/break-in.test.ts) and [`tests/two-accounts.test.ts`](tests/two-accounts.test.ts) attack a disposable copy to check many of these rules. No outside company has tested Veycord yet, and passing tests do not prove that it has no weaknesses.

## Run the tests

```sh
npm run test:unit
npm run test:db
npm run test:identity
npm run test:recovery
```

The last three create a disposable PostgreSQL server, so `initdb` and `pg_ctl` must be installed. They never touch an existing database.

## Hosted pilot

The hosted copy is run by one developer under its own [Terms](docs/legal/TERMS.md) and [Privacy notice](docs/legal/PRIVACY.md).

## Contributing and licence

Read [contributing](CONTRIBUTING.md) first, and report security problems [privately](SECURITY.md). The code is [Apache-2.0 licensed](LICENSE). Dependencies and brand files keep their own terms, listed in [third-party notices](THIRD_PARTY_NOTICES.md); GSAP uses its own no-charge licence. Architecture notes and decisions are in the [product brain](docs/brain/README.md).
