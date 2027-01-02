# Veycord Sentinel hosted service: Privacy notice

**Version 2026-12-31.** This notice explains how personal information is handled in the hosted Veycord Sentinel service at app.veycordsentinel.com, under the Protection of Personal Information Act 4 of 2013 (POPIA).

The service is run by **Nathan Mabasa**, an individual software developer in South Africa ("I", "me"). It is not run by a company. If a company takes over the service, account holders will be told by email first.

- **Responsible party and Information Officer:** Nathan Mabasa
- **Email:** nathan@thannlab.com

You may also complain to the Information Regulator: https://inforegulator.org.za.

## 1. Two kinds of data

1. **Account data.** I am the responsible party for this. It covers your name, email address, team name, password hash, encrypted authenticator secret and recovery codes, sign-in sessions with a description of the browser you used, bug reports you send, the Terms version you accepted and when if you signed up yourself, and security records of account actions. It comes from you, or from the person who invited you.
2. **Workspace data.** This is the security events your organisation sends, and the cases and notes your team writes. This can include codes that show whether events came from the same account or the same visitor. A WordPress site sends them only after its owner allows it. They contain no name or address, but they can recognise the same account or visitor again. If a connected app sends usernames or IP addresses, the service also makes codes like these from them, to link related events. Your organisation is the responsible party and decides what is sent. I am its operator and process the data only to provide the service, as section 4 of the Terms sets out.

Giving your name and email address is voluntary, but without them there can be no account.

## 2. Why account data is used

- To create and secure your account: email confirmation, multi-factor authentication and session management.
- To protect the service from abuse: rate limits and bot checks.
- To keep a record that you accepted the Terms.
- To show workspace administrators who is in their team, what they changed, and how many failed sign-ins the team's accounts had, by country.
- To send service emails: confirmation and password links, security notices, and, if you are a workspace administrator, alerts about websites your workspace monitors, about new findings, and about connected apps that stop sending or whose key ends. A finding alert names the rule, the app, the severity, a time and a count, not the people or addresses involved. An alert about a connected app names the app and a time. Administrators also get a summary on Monday morning with the name of the workspace, how many events and findings there were, which rules matched on which apps, which apps stopped and how full the workspace is. An administrator can turn off the summary, and the alerts about findings and connected apps. There is no marketing email.

The lawful basis is performing the agreement with you, and the legitimate interest in keeping the service secure. Account data is not sold.

## 3. What is deliberately not kept

- Sessions do not store your IP address.
- Failed sign-ins are counted by day and country. The network address is used to look up the country and is not stored with the count.
- Rate limits use one-way hashes of client network and email address, and delete them within about 10 minutes. While sign-up is open, a hash of the network made with a secret key is kept for the rest of the day, so one network cannot use up everyone's sign-ups. Wrong passwords are counted for about a day under a hash of the email address made with a secret key.
- After you sign in with your authenticator, a cookie lasting 90 days marks the browser as one you have used. It cannot sign anyone in. It keeps you from being locked out when someone else guesses at your password.
- Passwords are stored only as hashes. They cannot be read back.

## 4. Who processes data for the service

| Provider | Purpose | Location |
| --- | --- | --- |
| Rackzar | Server and database hosting | South Africa |
| Cloudflare | Network protection (Tunnel), bot check (Turnstile), email delivery, encrypted backups, and the AI model behind Veycord AI if your workspace turns it on | Global network, including outside South Africa; backups in Western Europe |
| [Have I Been Pwned](https://haveibeenpwned.com/Passwords) | Checks whether a new password is in a list of leaked passwords. It gets only the first five characters of a one-way hash of the password, which many passwords share, and nothing that identifies you | Global network, including outside South Africa |

Some information therefore leaves South Africa. This is needed to provide the service you signed up for, and Cloudflare is bound by its [data processing addendum](https://www.cloudflare.com/cloudflare-customer-dpa/) to protect it.

### Veycord AI

Veycord AI is off until an administrator of your workspace turns it on. While it is on, asking for an explanation sends a small set of facts about that finding, case or briefing to an AI model run by Cloudflare. That may happen outside South Africa.

- Account names, email addresses, IP addresses, device names, app names and web addresses are replaced with labels such as "Person 1" before anything is sent. Passwords and keys that the service recognises are removed.
- This is not perfect. A name typed into a note can be sent if it does not belong to a member of your workspace, so do not put personal details in notes that you want summarised.
- Cloudflare states that it [does not use customer content to train the models](https://developers.cloudflare.com/workers-ai/platform/data-usage/).
- Answers are kept for 30 days with the labels in place of the real names. A nightly job then removes them.
- AI only explains. It does not decide the severity of a finding, and it makes no decision about you or your account.

## 5. How long it is kept

- Self-service accounts that never confirm their email address are deleted about 24 hours after sign-up. Invited accounts that are never confirmed are deleted after about 8 days, once the invitation has ended.
- Throttling records for confirmation and password emails hold only a one-way hash of the address and are deleted after about 2 days.
- Workspace events are kept for 30 days by default, or as your workspace's retention setting says. Events that belong to a case are kept for as long as the case.
- Activity recorded from connected devices is kept for 14 days.
- For monitored websites the service keeps 30 days of daily results, the last 100 outages and 90 days of alerts.
- Alerts about findings are kept for at least 90 days. Older ones are removed when a new alert is made, and all of them with the workspace.
- Failed sign-in counts are kept for 30 days and bug reports for 180 days.
- An invitation holds the invited email address. It is deleted about a day after it expires, or 30 days after it is accepted. The workspace's activity log also shows who was invited and who left, to administrators only; the address is removed when that person's account is deleted.
- Cases and the workspace's own activity log are kept while the workspace exists.
- Account data is kept while your account exists, then deleted, except security records, which are kept for up to 365 days to investigate abuse. After deletion those hold a random account number, not your name or email address.
- Before each update the database is copied on the same server and the newest three copies are kept. Deleted data can remain in a copy until later updates replace it. These copies are not encrypted separately and stay on that server.
- Every night an encrypted copy of the database is stored with Cloudflare in Western Europe. These copies cannot be changed or deleted for 90 days and are then removed automatically, so deleted data can remain in them until then.

## 6. Your rights

You can delete your account yourself on the account page. You may also ask for access to, correction of or deletion of your personal information, and object to processing, by writing to the email address at the top of this notice from the address on your account.

When your account is deleted, any workspace that only you use is deleted with it. A workspace that other people still use stays with them, including cases and notes you wrote there, which then show a random account number instead of your name. If you are its only administrator, you will be asked to choose another one first.

For other data in a workspace, your request will be passed to the organisation that controls it.

## 7. Security incidents

If there are reasonable grounds to believe that someone unauthorised got access to personal information, the Information Regulator and the affected people will be told as POPIA section 22 requires, and workspace administrators without undue delay.
