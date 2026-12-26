<?php
/**
 * Plugin Name: Veycord Sentinel
 * Description: Keep a small local WordPress activity log, or connect selected security events to your own Veycord Sentinel workspace.
 * Version: 1.0.0
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * License: GPL-3.0-or-later
 * Text Domain: veycord-sentinel
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'VEYCORD_SENTINEL_PLUGIN_VERSION', '1.0.0' );
define( 'VEYCORD_SENTINEL_OPTION', 'veycord_sentinel_settings' );
define( 'VEYCORD_SENTINEL_HISTORY_OPTION', 'veycord_sentinel_local_history' );
define( 'VEYCORD_SENTINEL_QUEUE_OPTION', 'veycord_sentinel_event_queue' );
define( 'VEYCORD_SENTINEL_STATUS_OPTION', 'veycord_sentinel_delivery_status' );
define( 'VEYCORD_SENTINEL_QUEUE_LOCK', 'veycord_sentinel_queue_lock' );
define( 'VEYCORD_SENTINEL_FLUSH_LOCK', 'veycord_sentinel_flush_lock' );
define( 'VEYCORD_SENTINEL_MAX_QUEUE', 100 );

add_action( 'admin_menu', 'veycord_sentinel_add_settings_page' );
add_action( 'admin_init', 'veycord_sentinel_register_settings' );
add_action( 'admin_init', 'veycord_sentinel_register_privacy_policy_content' );
add_action( 'admin_notices', 'veycord_sentinel_admin_notice' );
add_action( 'admin_post_veycord_sentinel_test', 'veycord_sentinel_send_test_event' );
add_action( 'admin_post_veycord_sentinel_retry', 'veycord_sentinel_retry_queue' );
add_action( 'admin_post_veycord_sentinel_clear_history', 'veycord_sentinel_clear_history' );
add_action( 'veycord_sentinel_flush_queue', 'veycord_sentinel_flush_queue' );

add_action( 'wp_login_failed', 'veycord_sentinel_login_failed', 10, 1 );
add_action( 'wp_login', 'veycord_sentinel_login_succeeded', 10, 2 );
add_action( 'password_reset', 'veycord_sentinel_password_reset', 10, 2 );
add_action( 'user_register', 'veycord_sentinel_user_registered', 10, 1 );
add_action( 'delete_user', 'veycord_sentinel_user_deleted', 10, 1 );
add_action( 'activated_plugin', 'veycord_sentinel_plugin_activated', 10, 2 );
add_action( 'deactivated_plugin', 'veycord_sentinel_plugin_deactivated', 10, 2 );
add_action( 'switch_theme', 'veycord_sentinel_theme_changed', 10, 3 );
add_action( 'upgrader_process_complete', 'veycord_sentinel_update_completed', 10, 2 );
add_action( 'deleted_plugin', 'veycord_sentinel_plugin_deleted', 10, 2 );
add_action( 'add_user_role', 'veycord_sentinel_role_added', 10, 2 );
add_action( 'granted_super_admin', 'veycord_sentinel_super_admin_granted', 10, 0 );
add_action( 'profile_update', 'veycord_sentinel_profile_updated', 10, 2 );
// No arguments: this hook also passes the new password in plain text, which must never reach this plugin.
add_action( 'wp_create_application_password', 'veycord_sentinel_application_password_created', 10, 0 );
add_action( 'wp_ajax_edit-theme-plugin-file', 'veycord_sentinel_file_edit_requested', 0 );
// The same editor without JavaScript sends its form to these two pages.
add_action( 'load-plugin-editor.php', 'veycord_sentinel_file_edit_posted' );
add_action( 'load-theme-editor.php', 'veycord_sentinel_file_edit_posted' );
add_filter( 'plugin_action_links_' . plugin_basename( __FILE__ ), 'veycord_sentinel_action_links' );

function veycord_sentinel_add_settings_page() {
	add_options_page(
		__( 'Veycord Sentinel', 'veycord-sentinel' ),
		__( 'Veycord Sentinel', 'veycord-sentinel' ),
		'manage_options',
		'veycord-sentinel',
		'veycord_sentinel_render_settings_page'
	);
}

function veycord_sentinel_register_settings() {
	register_setting(
		'veycord_sentinel_settings_group',
		VEYCORD_SENTINEL_OPTION,
		array(
			'type'              => 'array',
			'default'           => array( 'local_enabled' => true, 'send_enabled' => false ),
			'sanitize_callback' => 'veycord_sentinel_sanitize_settings',
		)
	);
	add_settings_section(
		'veycord_sentinel_connection',
		__( 'Private collector connection', 'veycord-sentinel' ),
		'veycord_sentinel_render_connection_help',
		'veycord-sentinel'
	);
	add_settings_field(
		'veycord_sentinel_local_enabled',
		__( 'Standalone activity log', 'veycord-sentinel' ),
		'veycord_sentinel_render_local_field',
		'veycord-sentinel',
		'veycord_sentinel_connection'
	);
	add_settings_field(
		'veycord_sentinel_send_enabled',
		__( 'Connect to Sentinel', 'veycord-sentinel' ),
		'veycord_sentinel_render_send_field',
		'veycord-sentinel',
		'veycord_sentinel_connection'
	);
}

function veycord_sentinel_sanitize_settings( $input ) {
	$settings = array(
		'local_enabled' => is_array( $input ) && isset( $input['local_enabled'] ) && '1' === (string) $input['local_enabled'],
		'send_enabled' => is_array( $input ) && isset( $input['send_enabled'] ) && '1' === (string) $input['send_enabled'],
	);
	if ( $settings['send_enabled'] ) {
		veycord_sentinel_schedule_flush( 60 );
	}
	return $settings;
}

function veycord_sentinel_is_enabled() {
	$settings = get_option( VEYCORD_SENTINEL_OPTION, array() );
	return is_array( $settings ) && ! empty( $settings['send_enabled'] );
}

function veycord_sentinel_is_local_enabled() {
	$settings = get_option( VEYCORD_SENTINEL_OPTION, array( 'local_enabled' => true ) );
	if ( ! is_array( $settings ) || ! array_key_exists( 'local_enabled', $settings ) ) {
		return true;
	}
	return ! empty( $settings['local_enabled'] );
}

function veycord_sentinel_register_privacy_policy_content() {
	if ( function_exists( 'wp_add_privacy_policy_content' ) ) {
		wp_add_privacy_policy_content(
			__( 'Veycord Sentinel', 'veycord-sentinel' ),
			'<p>' . esc_html__( 'When an administrator configures a private Sentinel collector and enables delivery, this plugin sends selected WordPress sign-in and administration event summaries, their timestamps, the source name, and this site hostname to that configured server. It does not send usernames, email addresses, visitor IP addresses, request URLs, passwords, post content, or raw request data. The Sentinel operator controls access, retention, backups, and privacy terms for that server.', 'veycord-sentinel' ) . '</p>'
		);
	}
}

function veycord_sentinel_admin_notice() {
	if ( ! current_user_can( 'manage_options' ) || empty( $_GET['page'] ) || 'veycord-sentinel' !== sanitize_key( wp_unslash( $_GET['page'] ) ) || empty( $_GET['veycord_test'] ) ) {
		return;
	}
	$result = sanitize_key( wp_unslash( $_GET['veycord_test'] ) );
	if ( 'sent' === $result ) {
		echo '<div class="notice notice-success is-dismissible"><p>' . esc_html__( 'Synthetic test event accepted by Sentinel.', 'veycord-sentinel' ) . '</p></div>';
	} elseif ( 'failed' === $result ) {
		echo '<div class="notice notice-error"><p>' . esc_html__( 'Test event was not accepted. Check the private URL, token, source binding, server availability, and TLS configuration.', 'veycord-sentinel' ) . '</p></div>';
	} elseif ( 'not_configured' === $result ) {
		echo '<div class="notice notice-error"><p>' . esc_html__( 'Set the collector constants in wp-config.php before sending a test event.', 'veycord-sentinel' ) . '</p></div>';
	}
}

function veycord_sentinel_configuration() {
	if ( ! defined( 'VEYCORD_SENTINEL_URL' ) || ! defined( 'VEYCORD_SENTINEL_TOKEN' ) || ! defined( 'VEYCORD_SENTINEL_SOURCE' ) ) {
		return new WP_Error( 'veycord_not_configured', __( 'Add the collector URL, token, and source constants to wp-config.php.', 'veycord-sentinel' ) );
	}

	$url    = constant( 'VEYCORD_SENTINEL_URL' );
	$token  = constant( 'VEYCORD_SENTINEL_TOKEN' );
	$source = constant( 'VEYCORD_SENTINEL_SOURCE' );
	if ( ! is_string( $url ) || ! is_string( $token ) || ! is_string( $source ) ) {
		return new WP_Error( 'veycord_invalid_config', __( 'The collector constants have invalid values.', 'veycord-sentinel' ) );
	}

	$parts = wp_parse_url( $url );
	if ( ! is_array( $parts ) || empty( $parts['scheme'] ) || empty( $parts['host'] ) || isset( $parts['user'] ) || isset( $parts['pass'] ) || isset( $parts['query'] ) || isset( $parts['fragment'] ) || '/api/collector/v1/events' !== ( isset( $parts['path'] ) ? $parts['path'] : '' ) ) {
		return new WP_Error( 'veycord_invalid_url', __( 'Use a complete collector URL ending in /api/collector/v1/events, without credentials or query parameters.', 'veycord-sentinel' ) );
	}
	$is_loopback = in_array( strtolower( $parts['host'] ), array( 'localhost', '127.0.0.1', '::1' ), true );
	if ( ( 'https' !== strtolower( $parts['scheme'] ) && ! ( 'http' === strtolower( $parts['scheme'] ) && $is_loopback ) ) || strlen( $url ) > 500 ) {
		return new WP_Error( 'veycord_unsafe_url', __( 'Use HTTPS. HTTP is allowed only for localhost or loopback development.', 'veycord-sentinel' ) );
	}
	if ( ! preg_match( '/^vsc_[A-Za-z0-9_-]{43}$/', $token ) || ! preg_match( '/^[a-z][a-z0-9._-]{0,79}$/', $source ) ) {
		return new WP_Error( 'veycord_invalid_credential', __( 'The collector token or source does not match the expected format.', 'veycord-sentinel' ) );
	}
	return array( 'url' => $url, 'token' => $token, 'source' => $source );
}

function veycord_sentinel_render_connection_help() {
	$configured = ! is_wp_error( veycord_sentinel_configuration() );
	if ( $configured ) {
		echo '<p>' . esc_html__( 'Collector settings are present in wp-config.php. The token is not stored in the WordPress options table or shown here.', 'veycord-sentinel' ) . '</p>';
	} else {
		echo '<p>' . esc_html__( 'Configure the collector URL, token, and source in wp-config.php before enabling delivery. The token is never entered or stored on this settings page.', 'veycord-sentinel' ) . '</p>';
		echo '<ol><li>' . esc_html__( 'In your Veycord account, open Your connections and create an API key. Use a short name such as wordpress-production.', 'veycord-sentinel' ) . '</li>';
		echo '<li>' . esc_html__( 'Open wp-config.php on your server and paste these lines above the line that says to stop editing. Fill in your key and the same name.', 'veycord-sentinel' );
		echo '<pre><code>' . esc_html( "define( 'VEYCORD_SENTINEL_URL', 'https://app.veycordsentinel.com/api/collector/v1/events' );\ndefine( 'VEYCORD_SENTINEL_TOKEN', 'PASTE-YOUR-KEY-HERE' );\ndefine( 'VEYCORD_SENTINEL_SOURCE', 'wordpress-production' );" ) . '</code></pre></li>';
		echo '<li>' . esc_html__( 'Reload this page, turn on delivery and send a test event. If you run your own Sentinel server, use its address instead.', 'veycord-sentinel' ) . '</li></ol>';
	}
	echo '<p>' . esc_html__( 'When enabled, this plugin queues only the listed sign-in and administration events. It does not send activity until you enable it below.', 'veycord-sentinel' ) . '</p>';
}

function veycord_sentinel_render_local_field() {
	$settings = get_option( VEYCORD_SENTINEL_OPTION, array() );
	$enabled  = ! is_array( $settings ) || ! array_key_exists( 'local_enabled', $settings ) || ! empty( $settings['local_enabled'] );
	printf(
		'<label><input type="checkbox" name="%1$s[local_enabled]" value="1" %2$s> %3$s</label>',
		esc_attr( VEYCORD_SENTINEL_OPTION ),
		checked( $enabled, true, false ),
		esc_html__( 'Keep a private, bounded activity list in this WordPress installation (up to 100 recent events).', 'veycord-sentinel' )
	);
}

function veycord_sentinel_render_send_field() {
	$settings = get_option( VEYCORD_SENTINEL_OPTION, array() );
	$enabled  = is_array( $settings ) && ! empty( $settings['send_enabled'] );
	$config   = veycord_sentinel_configuration();
	$disabled = is_wp_error( $config );
	printf(
		'<label><input type="checkbox" name="%1$s[send_enabled]" value="1" %2$s %3$s> %4$s</label>',
		esc_attr( VEYCORD_SENTINEL_OPTION ),
		checked( $enabled, true, false ),
		disabled( $disabled, true, false ),
		esc_html__( 'I have reviewed the data disclosure and allow selected events to be sent to my configured private Sentinel server.', 'veycord-sentinel' )
	);
	if ( $disabled ) {
		echo '<p class="description">' . esc_html( $config->get_error_message() ) . '</p>';
	}
}

function veycord_sentinel_render_settings_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	$queue  = get_option( VEYCORD_SENTINEL_QUEUE_OPTION, array() );
	$history = get_option( VEYCORD_SENTINEL_HISTORY_OPTION, array() );
	$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
	$count  = is_array( $queue ) ? count( $queue ) : 0;
	$history = is_array( $history ) ? $history : array();
	$history_count = count( $history );
	$failed_logins = count( array_filter( $history, function ( $event ) { return isset( $event['attributes']['action'] ) && 'login_failed' === $event['attributes']['action']; } ) );
	$site_changes = count( array_filter( $history, function ( $event ) { return isset( $event['attributes']['category'] ) && 'site_change' === $event['attributes']['category']; } ) );
	$history = array_slice( array_reverse( $history ), 0, 20 );
	?>
	<div class="wrap">
		<h1><?php echo esc_html__( 'Veycord Sentinel', 'veycord-sentinel' ); ?></h1>
		<p><?php echo esc_html__( 'Use it as a lightweight standalone activity log, or connect it to your private Sentinel workspace for cross-source search, detections, and investigations. This plugin does not scan for vulnerabilities or change your site.', 'veycord-sentinel' ); ?></p>
		<p><strong><?php
		if ( veycord_sentinel_is_enabled() && ! is_wp_error( veycord_sentinel_configuration() ) ) {
			echo esc_html__( 'Connected mode is enabled.', 'veycord-sentinel' );
		} elseif ( veycord_sentinel_is_local_enabled() ) {
			echo esc_html__( 'Standalone mode is active. No event data is sent outside this WordPress site.', 'veycord-sentinel' );
		} else {
			echo esc_html__( 'Activity capture is paused. No event data is recorded or sent.', 'veycord-sentinel' );
		}
		?></strong></p>
		<h2><?php echo esc_html__( 'Local activity snapshot', 'veycord-sentinel' ); ?></h2>
		<p><?php printf( esc_html__( 'Recent activity saved: %1$d · Failed sign-ins: %2$d · Site changes: %3$d', 'veycord-sentinel' ), absint( $history_count ), $failed_logins, $site_changes ); ?></p>
		<?php if ( ! empty( $history ) ) : ?>
			<table class="widefat striped"><thead><tr><th><?php echo esc_html__( 'When (UTC)', 'veycord-sentinel' ); ?></th><th><?php echo esc_html__( 'Activity', 'veycord-sentinel' ); ?></th><th><?php echo esc_html__( 'Level', 'veycord-sentinel' ); ?></th></tr></thead><tbody>
			<?php foreach ( $history as $event ) : ?>
				<tr><td><?php echo esc_html( isset( $event['timestamp'] ) ? $event['timestamp'] : '' ); ?></td><td><?php echo esc_html( isset( $event['event'] ) ? $event['event'] : '' ); ?></td><td><?php echo esc_html( isset( $event['severity'] ) ? ucfirst( $event['severity'] ) : '' ); ?></td></tr>
			<?php endforeach; ?>
			</tbody></table>
		<?php else : ?>
			<p><?php echo esc_html__( 'No events recorded yet. The local event list is bounded and contains no usernames or visitor IP addresses.', 'veycord-sentinel' ); ?></p>
		<?php endif; ?>
		<form action="options.php" method="post">
			<?php settings_fields( 'veycord_sentinel_settings_group' ); ?>
			<?php do_settings_sections( 'veycord-sentinel' ); ?>
			<?php submit_button(); ?>
		</form>
		<h2><?php echo esc_html__( 'Delivery status', 'veycord-sentinel' ); ?></h2>
		<p><?php printf( esc_html__( 'Events waiting to send: %d of %d.', 'veycord-sentinel' ), absint( $count ), VEYCORD_SENTINEL_MAX_QUEUE ); ?></p>
		<?php if ( ! empty( $status['last_success'] ) ) : ?>
			<p><?php printf( esc_html__( 'Last successful delivery: %s UTC.', 'veycord-sentinel' ), esc_html( $status['last_success'] ) ); ?></p>
		<?php endif; ?>
		<?php if ( ! empty( $status['last_error'] ) ) : ?>
			<p role="status"><?php echo esc_html( $status['last_error'] ); ?></p>
		<?php endif; ?>
		<?php if ( ! empty( $status['dropped'] ) ) : ?>
			<p><?php printf( esc_html__( 'Events dropped because the queue was full or busy, or because Sentinel could not accept them: %d. These events cannot be recovered from the plugin.', 'veycord-sentinel' ), absint( $status['dropped'] ) ); ?></p>
		<?php endif; ?>
		<form action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" method="post">
			<input type="hidden" name="action" value="veycord_sentinel_test">
			<?php wp_nonce_field( 'veycord_sentinel_test' ); ?>
			<?php submit_button( __( 'Send a synthetic test event', 'veycord-sentinel' ), 'secondary', 'submit', false ); ?>
		</form>
		<?php if ( $count > 0 && veycord_sentinel_is_enabled() ) : ?>
			<form action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" method="post">
				<input type="hidden" name="action" value="veycord_sentinel_retry">
				<?php wp_nonce_field( 'veycord_sentinel_retry' ); ?>
				<?php submit_button( __( 'Retry queued events now', 'veycord-sentinel' ), 'secondary', 'submit', false ); ?>
			</form>
		<?php endif; ?>
		<?php if ( ! empty( $history ) ) : ?>
			<form action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" method="post">
				<input type="hidden" name="action" value="veycord_sentinel_clear_history">
				<?php wp_nonce_field( 'veycord_sentinel_clear_history' ); ?>
				<?php submit_button( __( 'Clear local activity', 'veycord-sentinel' ), 'delete', 'submit', false ); ?>
			</form>
		<?php endif; ?>
		<p><?php echo esc_html__( 'Standalone mode includes a recent activity list and simple counts. Connecting to Sentinel adds its workspace-wide event search, authored security checks, findings, and investigation cases. Those features use the private Sentinel installation; this plugin does not add them locally.', 'veycord-sentinel' ); ?></p>
		<p><?php echo esc_html__( 'WordPress Cron sends queued batches when the site is visited. Low-traffic sites should configure a real system scheduler. The queue holds at most 100 events; when it is full, the oldest failed sign-ins are dropped first and shown as a count.', 'veycord-sentinel' ); ?></p>
	</div>
	<?php
}

function veycord_sentinel_login_failed( $username ) {
	veycord_sentinel_queue_event( 'A sign-in attempt failed', 'medium', 'authentication', 'login_failed', 'failure' );
}

function veycord_sentinel_login_succeeded( $username, $user ) {
	veycord_sentinel_queue_event( 'A sign-in succeeded', 'low', 'authentication', 'login_succeeded', 'success' );
}

function veycord_sentinel_password_reset( $user, $new_pass ) {
	veycord_sentinel_queue_event( 'An account password was reset', 'medium', 'account', 'password_reset', 'success' );
}

function veycord_sentinel_user_registered( $user_id ) {
	veycord_sentinel_queue_event( 'A WordPress account was created', 'low', 'account', 'user_created', 'success' );
}

function veycord_sentinel_user_deleted( $user_id ) {
	veycord_sentinel_queue_event( 'A WordPress account was deleted', 'medium', 'account', 'user_deleted', 'success' );
}

function veycord_sentinel_plugin_activated( $plugin, $network_wide ) {
	veycord_sentinel_queue_event( 'A WordPress plugin was activated', 'low', 'site_change', 'plugin_activated', 'success' );
}

function veycord_sentinel_plugin_deactivated( $plugin, $network_wide ) {
	if ( plugin_basename( __FILE__ ) === $plugin ) {
		// Someone who breaks in may switch monitoring off first, and nothing can be sent later.
		veycord_sentinel_queue_event( 'The Veycord Sentinel plugin was deactivated', 'high', 'site_change', 'monitoring_deactivated', 'success' );
		veycord_sentinel_report_deactivation();
		wp_clear_scheduled_hook( 'veycord_sentinel_flush_queue' );
		return;
	}
	veycord_sentinel_queue_event( 'A WordPress plugin was deactivated', 'medium', 'site_change', 'plugin_deactivated', 'success' );
}

/** On its own, because a delivery that is already running or a long queue would hold it back. */
function veycord_sentinel_report_deactivation() {
	$config = veycord_sentinel_configuration();
	$queue  = get_option( VEYCORD_SENTINEL_QUEUE_OPTION, array() );
	$event  = is_array( $queue ) ? end( $queue ) : false;
	if ( ! veycord_sentinel_is_enabled() || is_wp_error( $config ) || ! $event || 'monitoring_deactivated' !== $event['attributes']['action'] ) {
		return;
	}
	$result = veycord_sentinel_post_events( $config, array( $event ) );
	if ( is_wp_error( $result ) || 202 !== (int) wp_remote_retrieve_response_code( $result ) || ! veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_QUEUE_LOCK, 3 ) ) {
		return;
	}
	try {
		$current = get_option( VEYCORD_SENTINEL_QUEUE_OPTION, array() );
		update_option( VEYCORD_SENTINEL_QUEUE_OPTION, array_values( array_filter( is_array( $current ) ? $current : array(), function ( $item ) use ( $event ) {
			return ! isset( $item['eventId'] ) || $item['eventId'] !== $event['eventId'];
		} ) ), false );
	} finally {
		delete_option( VEYCORD_SENTINEL_QUEUE_LOCK );
	}
}

function veycord_sentinel_theme_changed( $new_name, $new_theme, $old_theme ) {
	veycord_sentinel_queue_event( 'The active WordPress theme changed', 'low', 'site_change', 'theme_changed', 'success' );
}

function veycord_sentinel_update_completed( $upgrader, $options ) {
	if ( is_array( $options ) && isset( $options['action'] ) && 'install' === $options['action'] ) {
		veycord_sentinel_queue_event( 'A WordPress plugin or theme was installed', 'medium', 'site_change', 'extension_installed', 'success' );
		return;
	}
	veycord_sentinel_queue_event( 'A WordPress core, plugin, or theme update completed', 'low', 'site_change', 'update_completed', 'success' );
}

function veycord_sentinel_plugin_deleted( $plugin, $deleted ) {
	if ( $deleted ) {
		veycord_sentinel_queue_event( 'A WordPress plugin was deleted', 'medium', 'site_change', 'plugin_deleted', 'success' );
	}
}

/** Any role that can change settings counts, because sites can rename or add administrator roles. */
function veycord_sentinel_role_added( $user_id, $role ) {
	$details = get_role( $role );
	if ( $details && $details->has_cap( 'manage_options' ) ) {
		veycord_sentinel_queue_event( 'An account was given administrator access', 'high', 'account', 'administrator_added', 'success' );
	}
}

function veycord_sentinel_super_admin_granted() {
	veycord_sentinel_queue_event( 'An account was given administrator access', 'high', 'account', 'administrator_added', 'success' );
}

/** Only compares the old and new values. Neither is kept or sent. */
function veycord_sentinel_profile_updated( $user_id, $old_user ) {
	$user = get_userdata( $user_id );
	if ( ! $user || ! $old_user instanceof WP_User ) {
		return;
	}
	if ( $user->user_pass !== $old_user->user_pass ) {
		veycord_sentinel_queue_event( 'An account password was changed', 'medium', 'account', 'password_changed', 'success' );
	}
	// WordPress adds slashes to the old address before this hook, so an apostrophe would look like a change.
	if ( $user->user_email !== $old_user->user_email && $user->user_email !== wp_unslash( $old_user->user_email ) ) {
		veycord_sentinel_queue_event( 'An account email address was changed', 'medium', 'account', 'email_changed', 'success' );
	}
}

function veycord_sentinel_application_password_created() {
	veycord_sentinel_queue_event( 'An application password was created', 'medium', 'account', 'application_password_created', 'success' );
}

/** Runs before WordPress checks and saves the file, so it reports the attempt and does not claim that it worked. */
function veycord_sentinel_file_edit_requested() {
	if ( current_user_can( 'edit_plugins' ) || current_user_can( 'edit_themes' ) ) {
		veycord_sentinel_queue_event( 'A plugin or theme file edit was attempted in the dashboard', 'high', 'site_change', 'file_edit_attempted', 'attempted' );
	}
}

function veycord_sentinel_file_edit_posted() {
	if ( isset( $_SERVER['REQUEST_METHOD'] ) && 'POST' === $_SERVER['REQUEST_METHOD'] ) {
		veycord_sentinel_file_edit_requested();
	}
}

function veycord_sentinel_action_links( $links ) {
	array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=veycord-sentinel' ) ) . '">' . esc_html__( 'Settings', 'veycord-sentinel' ) . '</a>' );
	return $links;
}

function veycord_sentinel_queue_event( $event_name, $severity, $category, $action, $outcome ) {
	$local_enabled = veycord_sentinel_is_local_enabled();
	$send_enabled = veycord_sentinel_is_enabled();
	$config = $send_enabled ? veycord_sentinel_configuration() : null;
	if ( ! $local_enabled && ! $send_enabled ) {
		return;
	}
	if ( $send_enabled && is_wp_error( $config ) ) {
		$send_enabled = false;
	}
	$event = array(
		'eventId'   => wp_generate_uuid4(),
		'timestamp' => gmdate( 'c' ),
		'event'     => $event_name,
		'source'    => $send_enabled ? $config['source'] : 'wordpress-local',
		'host'      => substr( (string) wp_parse_url( home_url(), PHP_URL_HOST ), 0, 255 ),
		'severity'  => $severity,
		'outcome'   => $outcome,
		'attributes'=> array(
			'application' => 'wordpress',
			'category'    => $category,
			'action'      => $action,
		),
	);
	if ( '' === $event['host'] ) {
		$event['host'] = 'wordpress-site';
	}
	if ( ! veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_QUEUE_LOCK, 3 ) ) {
		veycord_sentinel_increment_dropped();
		veycord_sentinel_schedule_flush( 60 );
		return;
	}
	try {
		if ( $local_enabled ) {
			$history = get_option( VEYCORD_SENTINEL_HISTORY_OPTION, array() );
			$history = is_array( $history ) ? $history : array();
			$history[] = $event;
			update_option( VEYCORD_SENTINEL_HISTORY_OPTION, veycord_sentinel_make_room( $history ), false );
		}
		if ( $send_enabled ) {
			$queue = get_option( VEYCORD_SENTINEL_QUEUE_OPTION, array() );
			$queue = is_array( $queue ) ? $queue : array();
			$event['source'] = $config['source'];
			$queue[] = $event;
			if ( count( $queue ) > VEYCORD_SENTINEL_MAX_QUEUE ) {
				veycord_sentinel_increment_dropped();
			}
			update_option( VEYCORD_SENTINEL_QUEUE_OPTION, veycord_sentinel_make_room( $queue ), false );
		}
	} finally {
		delete_option( VEYCORD_SENTINEL_QUEUE_LOCK );
	}
	if ( $send_enabled ) {
		veycord_sentinel_schedule_flush( 60 );
	}
}

/**
 * Anyone can cause failed sign-ins, so the oldest of those make room first. Otherwise a flood of them
 * could push out the one record that matters, such as a new account or plugin.
 */
function veycord_sentinel_make_room( $events ) {
	while ( count( $events ) > VEYCORD_SENTINEL_MAX_QUEUE ) {
		$oldest = 0;
		foreach ( $events as $index => $event ) {
			if ( isset( $event['attributes']['action'] ) && 'login_failed' === $event['attributes']['action'] ) {
				$oldest = $index;
				break;
			}
		}
		array_splice( $events, $oldest, 1 );
	}
	return $events;
}

function veycord_sentinel_acquire_lock( $name, $attempts = 1 ) {
	for ( $attempt = 0; $attempt < $attempts; $attempt++ ) {
		if ( add_option( $name, time(), '', false ) ) {
			return true;
		}
		$locked_at = (int) get_option( $name, 0 );
		if ( $locked_at > 0 && time() - $locked_at > 30 ) {
			delete_option( $name );
		}
		usleep( 10000 );
	}
	return false;
}

function veycord_sentinel_set_batch_size( $size ) {
	$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
	$status = is_array( $status ) ? $status : array();
	$status['batch'] = absint( $size );
	update_option( VEYCORD_SENTINEL_STATUS_OPTION, $status, false );
}

function veycord_sentinel_increment_dropped() {
	$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
	$status = is_array( $status ) ? $status : array();
	$status['dropped'] = isset( $status['dropped'] ) ? min( 1000000000, absint( $status['dropped'] ) + 1 ) : 1;
	update_option( VEYCORD_SENTINEL_STATUS_OPTION, $status, false );
}

function veycord_sentinel_schedule_flush( $delay ) {
	if ( ! wp_next_scheduled( 'veycord_sentinel_flush_queue' ) ) {
		wp_schedule_single_event( time() + absint( $delay ), 'veycord_sentinel_flush_queue' );
	}
}

/** Sends events now. It neither reads nor changes the queue. */
function veycord_sentinel_post_events( $config, $events ) {
	return wp_remote_post(
		$config['url'],
		array(
			'timeout'             => 5,
			'redirection'         => 0,
			'blocking'            => true,
			'sslverify'           => true,
			'limit_response_size' => 2048,
			'headers'             => array(
				'Authorization' => 'Bearer ' . $config['token'],
				'Content-Type'  => 'application/json; charset=utf-8',
			),
			'body'                => wp_json_encode( array( 'events' => $events ) ),
		)
	);
}

function veycord_sentinel_flush_queue() {
	if ( ! veycord_sentinel_is_enabled() || ! veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_FLUSH_LOCK ) ) {
		return;
	}
	try {
		$config = veycord_sentinel_configuration();
		$queue  = get_option( VEYCORD_SENTINEL_QUEUE_OPTION, array() );
		if ( is_wp_error( $config ) || ! is_array( $queue ) || empty( $queue ) ) {
			return;
		}
		$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
		$size  = is_array( $status ) && ! empty( $status['batch'] ) ? absint( $status['batch'] ) : VEYCORD_SENTINEL_MAX_QUEUE;
		$batch = array_slice( $queue, 0, $size );
		$result = veycord_sentinel_post_events( $config, $batch );
		if ( is_wp_error( $result ) ) {
			veycord_sentinel_set_delivery_error( __( 'Delivery failed. Check the server URL and network, then retry.', 'veycord-sentinel' ) );
			veycord_sentinel_schedule_flush( 60 );
			return;
		}
		$code = (int) wp_remote_retrieve_response_code( $result );
		if ( 202 !== $code ) {
			$message = in_array( $code, array( 408, 429, 500, 502, 503, 504 ), true )
				? __( 'Sentinel is temporarily unavailable or rate-limited. The queued events will be retried.', 'veycord-sentinel' )
				: __( 'Sentinel rejected the queued events. Check the collector URL, source binding, token, and event contract.', 'veycord-sentinel' );
			veycord_sentinel_set_delivery_error( $message );
			if ( in_array( $code, array( 408, 429, 500, 502, 503, 504 ), true ) ) {
				veycord_sentinel_schedule_flush( veycord_sentinel_retry_delay( $result ) );
			}
			if ( 400 !== $code ) {
				return;
			}
			// One bad event spoils its batch. Smaller batches find it, so only that event is given up.
			if ( count( $batch ) > 1 ) {
				veycord_sentinel_set_batch_size( (int) ceil( count( $batch ) / 2 ) );
				veycord_sentinel_schedule_flush( 10 );
				return;
			}
			veycord_sentinel_set_batch_size( 0 );
			veycord_sentinel_increment_dropped();
		}
		$sent_ids = array_column( $batch, 'eventId' );
		$remaining = $queue;
		if ( veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_QUEUE_LOCK, 3 ) ) {
			try {
				$current = get_option( VEYCORD_SENTINEL_QUEUE_OPTION, array() );
				$current = is_array( $current ) ? $current : array();
				$remaining = array_values( array_filter( $current, function ( $event ) use ( $sent_ids ) {
					return ! isset( $event['eventId'] ) || ! in_array( $event['eventId'], $sent_ids, true );
				} ) );
				update_option( VEYCORD_SENTINEL_QUEUE_OPTION, $remaining, false );
			} finally {
				delete_option( VEYCORD_SENTINEL_QUEUE_LOCK );
			}
		}
		$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
		$status = is_array( $status ) ? $status : array();
		if ( 202 === $code ) {
			$status['last_success'] = gmdate( 'Y-m-d H:i:s' );
			unset( $status['last_error'] );
		}
		update_option( VEYCORD_SENTINEL_STATUS_OPTION, $status, false );
		if ( ! empty( $remaining ) ) {
			veycord_sentinel_schedule_flush( 60 );
		}
	} finally {
		delete_option( VEYCORD_SENTINEL_FLUSH_LOCK );
	}
}

function veycord_sentinel_set_delivery_error( $message ) {
	$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
	$status = is_array( $status ) ? $status : array();
	$status['last_error'] = $message;
	update_option( VEYCORD_SENTINEL_STATUS_OPTION, $status, false );
}

function veycord_sentinel_retry_delay( $response ) {
	$retry_after = wp_remote_retrieve_header( $response, 'retry-after' );
	if ( is_string( $retry_after ) && preg_match( '/^\d+$/', $retry_after ) ) {
		return min( 3600, max( 1, (int) $retry_after ) );
	}
	if ( is_string( $retry_after ) && '' !== $retry_after ) {
		$retry_time = strtotime( $retry_after );
		if ( false !== $retry_time ) {
			return min( 3600, max( 1, $retry_time - time() ) );
		}
	}
	return 60;
}

function veycord_sentinel_send_test_event() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'You are not allowed to send a test event.', 'veycord-sentinel' ), '', array( 'response' => 403 ) );
	}
	check_admin_referer( 'veycord_sentinel_test' );
	$config = veycord_sentinel_configuration();
	if ( is_wp_error( $config ) ) {
		wp_safe_redirect( add_query_arg( 'veycord_test', 'not_configured', admin_url( 'options-general.php?page=veycord-sentinel' ) ) );
		exit;
	}
	$event = array(
		'eventId'   => wp_generate_uuid4(),
		'timestamp' => gmdate( 'c' ),
		'event'     => 'Synthetic WordPress connection check',
		'source'    => $config['source'],
		'host'      => substr( (string) wp_parse_url( home_url(), PHP_URL_HOST ), 0, 255 ),
		'severity'  => 'low',
		'outcome'   => 'Success',
		'attributes'=> array( 'application' => 'wordpress', 'synthetic' => true, 'purpose' => 'connection-check' ),
	);
	if ( '' === $event['host'] ) {
		$event['host'] = 'wordpress-site';
	}
	$result = wp_remote_post(
		$config['url'],
		array(
			'timeout'             => 5,
			'redirection'         => 0,
			'sslverify'           => true,
			'limit_response_size' => 2048,
			'headers'             => array( 'Authorization' => 'Bearer ' . $config['token'], 'Content-Type' => 'application/json; charset=utf-8' ),
			'body'                => wp_json_encode( array( 'events' => array( $event ) ) ),
		)
	);
	$success = ! is_wp_error( $result ) && 202 === (int) wp_remote_retrieve_response_code( $result );
	wp_safe_redirect( add_query_arg( 'veycord_test', $success ? 'sent' : 'failed', admin_url( 'options-general.php?page=veycord-sentinel' ) ) );
	exit;
}

function veycord_sentinel_retry_queue() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'You are not allowed to retry delivery.', 'veycord-sentinel' ), '', array( 'response' => 403 ) );
	}
	check_admin_referer( 'veycord_sentinel_retry' );
	veycord_sentinel_flush_queue();
	wp_safe_redirect( admin_url( 'options-general.php?page=veycord-sentinel' ) );
	exit;
}

function veycord_sentinel_clear_history() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'You are not allowed to clear local activity.', 'veycord-sentinel' ), '', array( 'response' => 403 ) );
	}
	check_admin_referer( 'veycord_sentinel_clear_history' );
	delete_option( VEYCORD_SENTINEL_HISTORY_OPTION );
	wp_safe_redirect( admin_url( 'options-general.php?page=veycord-sentinel' ) );
	exit;
}

function veycord_sentinel_plugin_deactivation() {
	wp_clear_scheduled_hook( 'veycord_sentinel_flush_queue' );
}
register_deactivation_hook( __FILE__, 'veycord_sentinel_plugin_deactivation' );
