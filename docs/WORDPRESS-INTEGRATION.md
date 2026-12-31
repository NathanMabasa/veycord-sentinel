# WordPress integration

This plugin sends selected WordPress runtime and administration events to a private Veycord Sentinel collector. It is a reporting plugin, not a security scanner: it does not inspect PHP source, plugins for known vulnerabilities, site configuration, or deployed routes, and it does not apply fixes. Code/configuration review and plain-English remediation remain separate product work.

## Requirements

- A private Node/PostgreSQL Sentinel installation with the collector receiver enabled.
- A source-bound collector credential issued by the operator for a lowercase source slug such as `wordpress-production`.
- WordPress 6.4+, PHP 7.4+, and outbound HTTPS access from the WordPress server to the configured Sentinel server.
- A private `wp-config.php` configuration. The collector token is not stored in WordPress settings.

Follow [private workspace setup](PRIVATE-WORKSPACE.md) and [collector setup](COLLECTORS.md). The receiver is opt-in and is not available in the public synthetic Worker.

## Install and connect

Download the plugin ZIP from [veycordsentinel.com/downloads/veycord-sentinel-wordpress-1.2.0.zip](https://veycordsentinel.com/downloads/veycord-sentinel-wordpress-1.2.0.zip) (built from `integrations/wordpress/veycord-sentinel/` by `npm run build:public`), then install it from **Plugins → Add New → Upload Plugin**. The ZIP contains a standard `veycord-sentinel/` plugin directory. You can also copy `integrations/wordpress/veycord-sentinel/` into `wp-content/plugins/veycord-sentinel/` and activate it. Add the address and your key to `wp-config.php`, above the stop-editing line:

```php
define( 'VEYCORD_SENTINEL_URL', 'https://app.veycordsentinel.com/api/collector/v1/events' );
define( 'VEYCORD_SENTINEL_TOKEN', 'vsc_<the-one-time-secret-from-the-private-credential-file>' );
```

The key says which app is sending. `VEYCORD_SENTINEL_SOURCE`, which version 1.0.0 needed, still works: set it only if your own Sentinel server is older than 27 December 2026, to exactly the name the key was made for. Keep the token out of the WordPress database, page builder, browser, command history, source control, logs and screenshots. Remote endpoints must use HTTPS. HTTP is allowed only for localhost/loopback development. The URL is a trusted server configuration value in `wp-config.php`, not an editable browser/admin input; this allows an operator to use a private network hostname or address while keeping remote plaintext disabled. Redirects are refused and TLS certificates are verified.

Open **Settings → Veycord Sentinel**, review what is sent, allow sending and save. The plugin sends one test event right away and says whether Veycord accepted it. If not, the page shows the reason. **Send a test event** repeats it. Search for “Veycord connection test” to find it.

## What is sent

When enabled, the plugin reports failed/successful sign-ins, password resets, password and email changes, new application passwords, account creation/deletion, new administrators, plugin installation/activation/deactivation/deletion, theme changes, dashboard file edit attempts, and completed WordPress updates. A file edit is reported before WordPress saves it, so it means an attempt. Changes made directly in the database or over SSH are not seen. Events contain a generated retry ID, UTC timestamp, configured source slug, site hostname, fixed event description, and small category/action/outcome fields. It deliberately excludes usernames, email addresses, user IDs, visitor IPs, request URLs, referrers, passwords, post content, plugin names, and raw request data.

In standalone mode, events are kept only in a local WordPress option with a cap of 100 recent summaries. In connected mode, a separate queue capped at 100 events is delivered in batches through WordPress Cron. When the queue is full, the oldest failed sign-ins make room first, and the dropped count is shown in settings. Temporary delivery errors keep the queue and retry. A wrong key or source name also keeps the queue until an administrator corrects it. A single event that Sentinel can never accept is dropped, so it does not hold up the others. Low-traffic sites need a real system scheduler for timely Cron execution. This is best-effort delivery, not a durable source journal or a guarantee that every event reaches Sentinel.

### Attack stories (off until you allow them)

With **Attack stories** on, each event also carries `personCode` and `visitorCode`. They are keyed hashes (HMAC-SHA256, 32 hex characters) of the account number and of the visitor's address, or its /64 for IPv6. The key is the site's own WordPress secret, so Veycord cannot turn a code back into a name or address, and codes from two sites do not match unless the sites share those secrets, as a cloned site does. What someone types as a username is only looked up on the site and never sent. Private addresses are left out. When a proxy header is present, no visitor code is sent and events are linked by account only. Behind a proxy or Cloudflare, set `VEYCORD_SENTINEL_VISITOR_HEADER` as the plugin's readme explains. The codes can still count as personal information. Switching the setting off also removes them from events that are still waiting.

WordPress does not tell plugins about a successful sign-in through XML-RPC, so a password that was guessed there raises no story. Block `xmlrpc.php` if nothing you use needs it.

Five failed sign-ins within five minutes make one finding (rule VC-008, see [the detection rules](DETECTION-RULES.md)). The adapter only reports events; one event alone is not an attack.

## Privacy and plugin-review notes

No remote request occurs on activation. Automatic delivery remains off until the administrator allows it. Allowing it sends one test event right away, and the test button sends one when clicked. Local event capture is on by default and can be turned off separately. Configuration and outbound consent happen on the site's own admin screen. The plugin uses the WordPress Settings API, `manage_options`, nonces for actions, output escaping, TLS certificate verification, no redirects, and a bounded response/body contract. Its uninstall handler removes the plugin's settings, local history, bounded event queue, and delivery status; deactivation sends one last report if delivery is on, then stops sending and preserves the local history and any unsent events.

The site's privacy policy should explain that selected event summaries, timestamps, and site hostname are sent to the operator-configured Sentinel server. The included readme supplies draft text. Operators are responsible for their collector's access control, retention, backups, and applicable privacy obligations.

The package is not submitted to WordPress.org. Before distribution there, update the readme's tested WordPress version and contributor identity, run the official readme validator and Plugin Check, test against supported PHP/WordPress versions, review external-service disclosure and GPL-compatible provenance, and conduct a security review. WordPress.org may require additional changes after manual review.

## Next steps toward web app security fixes

This runtime adapter is one half of the intended product. Veycord still needs a local-first web app review flow that can inspect an explicitly selected repository or uploaded build artifact, report deterministic checks with file/line evidence and plain-language explanations, and suggest reviewable patches without applying them automatically. That work needs a separate scope for supported frameworks, safe archive parsing, secret redaction, dependency advisory sources, licenses, limits, and prompt-injection controls. No repository scanner or automatic fixer is included here.

The longer product direction is recorded in the [product thesis](brain/00-Product/Product%20Thesis.md), [AI assistant plan](brain/00-Product/AI%20Assistant%20Product%20Plan.md), and [build map](brain/09-Engineering/Build%20Map%20and%20Traceability.md).
