=== Veycord Sentinel ===
Contributors: veycord
Tags: security, monitoring, activity log, login, alerts
Requires at least: 6.4
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.2.0
License: GPL-3.0-or-later
License URI: https://www.gnu.org/licenses/gpl-3.0.html

A light WordPress activity log that can also send sign-ins and important changes to your Veycord workspace.

== Description ==

Veycord Sentinel is an open-source security monitoring service that you can use on veycordsentinel.com or run yourself. This plugin works in two modes:

* Standalone: keep a small local activity list and simple counts in WordPress.
* Connected: send selected WordPress activity to your Sentinel workspace. Sentinel adds workspace-wide event search, authored security checks, findings, and investigation cases.

Neither mode scans WordPress files, identifies all vulnerabilities, or automatically changes your site.

Automatic event delivery stays off until an administrator configures the collector and enables it in Settings > Veycord Sentinel. No request is made on plugin activation. Allowing delivery sends one test event right away. The collector token is defined in wp-config.php and is never stored in WordPress options. Standalone local activity capture is enabled by default, can be disabled, and stores at most 100 recent event summaries. The “Send a test event” button makes one explicit outbound request when clicked, even before regular delivery is enabled.

Events exclude usernames, email addresses, user IDs, visitor IP addresses, request URLs, referrers, passwords, post content, plugin names, and raw request data. Events include the WordPress site's hostname, a generated event ID, event time, a fixed event description, and a small category/action/outcome value. A test event can also be sent manually from the settings page.

If an administrator also allows attack stories, each event includes two scrambled codes: one for the account and one for the visitor's network address. The same account or visitor always gives the same code, so Veycord can see that a guessed password worked and what was changed afterwards. The codes are keyed hashes. The secret that makes them stays on this site, so neither a name nor an address can be read from them or looked up in Veycord. This is off until you switch it on.

The plugin queues at most 100 events in the local WordPress database and sends batches using WordPress Cron. Events may be delayed on low-traffic sites. When the queue is full, the oldest failed sign-ins make room first, and the number of dropped events is shown. This is best-effort delivery, not a durable audit archive. Configure a real system scheduler for low-traffic WordPress installations.

== Installation ==

1. Install and activate the plugin.
2. In Veycord, open Get started, choose WordPress and create a key for this site. If you run your own Sentinel server, follow the collector guide: https://github.com/NathanMabasa/veycord-sentinel/blob/main/docs/COLLECTORS.md
3. Add the lines Veycord shows you to wp-config.php, above the “stop editing” line. Keep the key private.

   define( 'VEYCORD_SENTINEL_URL', 'https://app.veycordsentinel.com/api/collector/v1/events' );
   define( 'VEYCORD_SENTINEL_TOKEN', 'vsc_REPLACE_TOKEN' );

4. Open Settings > Veycord Sentinel, review what is sent, allow sending and save.
5. The plugin sends one test event right away. The page then says that it is connected, or why not. The test event is stored in Sentinel like other events.

HTTP is allowed only for localhost/loopback development. Remote Sentinel URLs must use HTTPS. Redirects are disabled and TLS certificate verification remains enabled.

== Frequently Asked Questions ==

= Does the plugin fix vulnerabilities? =

No. It reports a limited set of runtime and administrative events. It does not inspect source code or configuration, recommend patches, or make changes. Review findings and changes yourself.

= What events are sent? =

Failed and successful sign-ins, password resets, password and email changes, new application passwords, account creation/deletion, new administrators, plugin installation/activation/deactivation/deletion, theme changes, attempts to edit plugin or theme files in the dashboard, and completed core/plugin/theme updates. The plugin does not claim to correlate separate events into an attack detection.

= Which server receives the events? =

Only the one you set in wp-config.php: the hosted service at app.veycordsentinel.com, or your own Sentinel server. Nothing is sent until you turn delivery on. The hosted service's terms and privacy notice are at https://github.com/NathanMabasa/veycord-sentinel/tree/main/docs/legal

= What happens if Sentinel is unavailable? =

The plugin retains queued events and retries temporary errors through WordPress Cron. The queue is limited to 100 events. A wrong key or name keeps the queue until an administrator corrects it. When the queue is full, the oldest failed sign-ins are dropped first and counted.

= What data is stored locally? =

The local capture/connection settings, recent activity summaries (up to 100), queued event summaries (up to 100), and a small delivery status record are stored in WordPress options. Deactivating the plugin sends one last report if delivery is on, then stops delivery and keeps local history and any unsent events. Uninstalling removes these plugin options. An administrator can clear local activity from the settings screen.

== Privacy ==

After an administrator configures a private collector and explicitly enables delivery, this plugin sends the event fields described above from the WordPress server to the URL configured in wp-config.php. The Sentinel operator controls that server's access, retention, backups, and privacy terms. The plugin itself does not send usernames, email addresses, account numbers or visitor IP addresses. With attack stories allowed, it sends codes that recognise the same account or visitor again. These can count as personal information under laws such as POPIA and the GDPR. A site's hostname may still identify the site or its operator.

Add the following to your site's privacy policy if applicable: “This site sends selected WordPress security activity, including event times and the site hostname, to our configured Veycord Sentinel security monitoring server. The site administrator controls the server and its retention settings.”

If you allow attack stories, add: “These events include codes that show whether they came from the same account or the same visitor. The codes contain no name or address, but they can recognise the same account or visitor again. We use them to detect break-ins and keep them for [the retention period of your Veycord workspace].”

== Attack stories behind a proxy or Cloudflare ==

If visitors reach your site through a proxy, WordPress may see the proxy's address instead of the visitor's. The plugin then sends no visitor code, and events are linked by account only. To link by visitor as well, tell the plugin which header your proxy sets, in wp-config.php:

`define( 'VEYCORD_SENTINEL_VISITOR_HEADER', 'HTTP_CF_CONNECTING_IP' );`

If your site has no proxy, use `REMOTE_ADDR` as the value. Visitors then cannot leave out their own code by adding a proxy header to their request.

`HTTP_X_REAL_IP` and `HTTP_TRUE_CLIENT_IP` also work. Set this only when your server accepts visitors from that proxy alone, because otherwise anyone can write the header themselves.

== Changelog ==

= 1.2.0 =
* New, and off until you allow it: attack stories. Veycord can warn you when a sign-in worked after repeated failures, and show what was changed afterwards.
* Fixed: when many sign-ins happened at the same moment, some events were lost.
* Event times are exact to the millisecond, so events keep their order.

= 1.1.0 =
* Only an address and a key are needed. The key says which site is sending. The old line with the name still works.
* A test event is sent as soon as you allow sending, so you know right away that it works.
* When Veycord refuses something, the settings page shows the reason.
* Failed sign-ins arrive sooner.

= 1.0.0 =
* Reports new administrators, new application passwords, changed passwords and email addresses, installed and deleted plugins, and attempts to edit files in the dashboard.
* Switching this plugin off is reported right away, because an intruder may do that first.
* Setup steps and the lines for wp-config.php are shown on the settings page.
* Uninstalling cleans up every site in a network.

= 0.1.1 =
* A flood of failed sign-ins can no longer push out other security events.
* One event that cannot be accepted no longer holds up later events.

= 0.1.0 =
* Initial opt-in event adapter for private Veycord Sentinel collector installations.
