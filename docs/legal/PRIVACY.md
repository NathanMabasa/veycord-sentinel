# Veycord Sentinel hosted service: Privacy notice

> **DRAFT for legal review, version 2026-12-11.** This is not legal advice. Replace every `[bracketed]` item, confirm each processing location with your providers, and have the notice reviewed before the hosted service accepts real customer data. Update `TERMS_VERSION` in `server/identity/terms.ts` when this text changes.

This notice explains how [Operator legal name] ("we") handles personal information for the hosted Veycord Sentinel service, under the Protection of Personal Information Act 4 of 2013 (POPIA).

**Information Officer:** [name], [email]. You may also complain to the Information Regulator: https://inforegulator.org.za.

## 1. Two kinds of data

1. **Account data.** We are the responsible party for this. It covers your name, email address, organisation or team name, password hash, authenticator secret, recovery-code hashes, sign-in sessions, the Terms version you accepted and when, and security audit records of account actions.
2. **Workspace data.** This is the security events your organisation sends. Your organisation is the responsible party and decides what is sent. We are its operator and process the data only to provide the service, under the data processing agreement.

## 2. Why we use account data

- To create and secure your account: email confirmation, multi-factor authentication and session management.
- To protect the service from abuse: rate limits and bot checks.
- To keep a record that you accepted the Terms.
- To send service emails: confirmation links and security notices. We do not send marketing.

The lawful basis is performing our agreement with you, and our legitimate interest in keeping the service secure.

## 3. What we deliberately do not keep

- Sessions do not store your IP address.
- Rate limits use one-way hashes of client network and email address, and delete them within about 10 minutes.
- Passwords and recovery codes are stored only as hashes.

## 4. Who processes data for us

| Provider | Purpose | Location |
| --- | --- | --- |
| Rackzar | Server and database hosting | [confirm: South Africa] |
| Cloudflare | Network protection (Tunnel), bot check (Turnstile), email delivery | Global network, including outside South Africa |
| Cloudflare R2 | Encrypted backups | [confirm region]; outside South Africa |

Where information is transferred outside South Africa, we rely on [POPIA section 72 basis, for example the provider's binding agreement]. Backups are encrypted before they leave our server, and the provider does not hold the key.

## 5. How long we keep it

- Self-service accounts that never confirm their email address are deleted about 24 hours after sign-up. Invited accounts that are never confirmed remain until the operator removes them.
- Throttling records for confirmation emails hold only a one-way hash of the address and are deleted after 2 days.
- Workspace events are kept for 30 days by default, or as your workspace's retention setting says.
- Account data is kept while your account exists, then deleted, except security audit records, which are kept for [period] to investigate abuse.
- Encrypted backups expire after [35] days.

## 6. Your rights

You may ask for access to, correction of or deletion of your personal information, and object to processing, by emailing [Information Officer email]. For data in a workspace, we will pass your request to the organisation that controls that workspace.

## 7. Security incidents

If personal information is compromised, we will notify the Information Regulator and the affected people as POPIA section 22 requires, and tell workspace owners without undue delay.
