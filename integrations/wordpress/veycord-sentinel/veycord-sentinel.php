<?php
/**
 * Plugin Name: Veycord Sentinel
 * Description: Keep a small local WordPress activity log, or connect selected security events to your own Veycord Sentinel workspace.
 * Version: 1.2.0
 * Requires at least: 6.4
 * Requires PHP: 7.4
 * License: GPL-3.0-or-later
 * Text Domain: veycord-sentinel
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

define( 'VEYCORD_SENTINEL_PLUGIN_VERSION', '1.2.0' );
define( 'VEYCORD_SENTINEL_OPTION', 'veycord_sentinel_settings' );
define( 'VEYCORD_SENTINEL_HISTORY_OPTION', 'veycord_sentinel_local_history' );
define( 'VEYCORD_SENTINEL_QUEUE_OPTION', 'veycord_sentinel_event_queue' );
define( 'VEYCORD_SENTINEL_STATUS_OPTION', 'veycord_sentinel_delivery_status' );
define( 'VEYCORD_SENTINEL_QUEUE_LOCK', 'veycord_sentinel_queue_lock' );
define( 'VEYCORD_SENTINEL_FLUSH_LOCK', 'veycord_sentinel_flush_lock' );
define( 'VEYCORD_SENTINEL_MAX_QUEUE', 100 );

add_action( 'add_option_' . VEYCORD_SENTINEL_OPTION, 'veycord_sentinel_settings_added', 10, 2 );
add_action( 'update_option_' . VEYCORD_SENTINEL_OPTION, 'veycord_sentinel_settings_changed', 10, 2 );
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
			'default'           => array( 'local_enabled' => true, 'send_enabled' => false, 'link_enabled' => false ),
			'sanitize_callback' => 'veycord_sentinel_sanitize_settings',
		)
	);
	add_settings_section(
		'veycord_sentinel_connection',
		__( 'Connection to Veycord', 'veycord-sentinel' ),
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
	add_settings_field(
		'veycord_sentinel_link_enabled',
		__( 'Attack stories', 'veycord-sentinel' ),
		'veycord_sentinel_render_link_field',
		'veycord-sentinel',
		'veycord_sentinel_connection'
	);
}

function veycord_sentinel_sanitize_settings( $input ) {
	$settings = array(
		'local_enabled' => is_array( $input ) && isset( $input['local_enabled'] ) && '1' === (string) $input['local_enabled'],
		'send_enabled' => is_array( $input ) && isset( $input['send_enabled'] ) && '1' === (string) $input['send_enabled'],
		'link_enabled' => is_array( $input ) && isset( $input['link_enabled'] ) && '1' === (string) $input['link_enabled'],
	);
	if ( $settings['send_enabled'] ) {
		veycord_sentinel_schedule_flush( 60 );
	}
	return $settings;
}

function veycord_sentinel_settings_added( $name, $settings ) {
	veycord_sentinel_settings_changed( array(), $settings );
}

/** Someone who has just allowed sending wants to know at once whether it works. */
function veycord_sentinel_settings_changed( $before, $after ) {
	if ( empty( $before['send_enabled'] ) && ! empty( $after['send_enabled'] ) ) {
		veycord_sentinel_check_connection();
	}
}

function veycord_sentinel_is_enabled() {
	$settings = get_option( VEYCORD_SENTINEL_OPTION, array() );
	return is_array( $settings ) && ! empty( $settings['send_enabled'] );
}

/** Off until the site owner agrees, because a code that means "the same person again" can be personal information. */
function veycord_sentinel_is_link_enabled() {
	$settings = get_option( VEYCORD_SENTINEL_OPTION, array() );
	return is_array( $settings ) && ! empty( $settings['link_enabled'] );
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
			'<p>' . esc_html__( 'When an administrator configures a private Sentinel collector and enables delivery, this plugin sends selected WordPress sign-in and administration event summaries, their timestamps, the source name, and this site hostname to that configured server. It does not send usernames, email addresses, visitor IP addresses, request URLs, passwords, post content, or raw request data. If the administrator also allows attack stories, events include two scrambled codes that show whether events came from the same account or the same visitor. The codes are made with a secret that stays on this site. The Sentinel operator controls access, retention, backups, and privacy terms for that server.', 'veycord-sentinel' ) . '</p>'
		);
	}
}

function veycord_sentinel_admin_notice() {
	if ( ! current_user_can( 'manage_options' ) || empty( $_GET['page'] ) || 'veycord-sentinel' !== sanitize_key( wp_unslash( $_GET['page'] ) ) || empty( $_GET['veycord_test'] ) ) {
		return;
	}
	$result = sanitize_key( wp_unslash( $_GET['veycord_test'] ) );
	if ( 'sent' === $result ) {
		echo '<div class="notice notice-success is-dismissible"><p>' . esc_html__( 'Connected. Your test event is in Veycord.', 'veycord-sentinel' ) . '</p></div>';
	} elseif ( 'failed' === $result ) {
		echo '<div class="notice notice-error"><p>' . esc_html__( 'The test event did not arrive. The reason is under Delivery status below.', 'veycord-sentinel' ) . '</p></div>';
	} elseif ( 'not_configured' === $result ) {
		echo '<div class="notice notice-error"><p>' . esc_html__( 'Add your Veycord address and key to wp-config.php first.', 'veycord-sentinel' ) . '</p></div>';
	}
}

function veycord_sentinel_configuration() {
	if ( ! defined( 'VEYCORD_SENTINEL_URL' ) || ! defined( 'VEYCORD_SENTINEL_TOKEN' ) ) {
		return new WP_Error( 'veycord_not_configured', __( 'Add your Veycord address and key to wp-config.php first.', 'veycord-sentinel' ) );
	}

	$url    = constant( 'VEYCORD_SENTINEL_URL' );
	$token  = constant( 'VEYCORD_SENTINEL_TOKEN' );
	// The key says which app is sending. Version 1.0.0 asked for the name too, and an older server still needs it.
	$source = defined( 'VEYCORD_SENTINEL_SOURCE' ) ? constant( 'VEYCORD_SENTINEL_SOURCE' ) : '';
	if ( ! is_string( $url ) || ! is_string( $token ) || ! is_string( $source ) ) {
		return new WP_Error( 'veycord_invalid_config', __( 'The Veycord lines in wp-config.php have invalid values.', 'veycord-sentinel' ) );
	}

	$parts = wp_parse_url( $url );
	if ( ! is_array( $parts ) || empty( $parts['scheme'] ) || empty( $parts['host'] ) || isset( $parts['user'] ) || isset( $parts['pass'] ) || isset( $parts['query'] ) || isset( $parts['fragment'] ) || '/api/collector/v1/events' !== ( isset( $parts['path'] ) ? $parts['path'] : '' ) ) {
		return new WP_Error( 'veycord_invalid_url', __( 'The Veycord address must end in /api/collector/v1/events, with nothing after it.', 'veycord-sentinel' ) );
	}
	$is_loopback = in_array( strtolower( $parts['host'] ), array( 'localhost', '127.0.0.1', '::1' ), true );
	if ( ( 'https' !== strtolower( $parts['scheme'] ) && ! ( 'http' === strtolower( $parts['scheme'] ) && $is_loopback ) ) || strlen( $url ) > 500 ) {
		return new WP_Error( 'veycord_unsafe_url', __( 'Use HTTPS. HTTP is allowed only for localhost or loopback development.', 'veycord-sentinel' ) );
	}
	if ( ! preg_match( '/^vsc_[A-Za-z0-9_-]{43}$/', $token ) || ( '' !== $source && ! preg_match( '/^[a-z][a-z0-9._-]{0,79}$/', $source ) ) ) {
		return new WP_Error( 'veycord_invalid_credential', __( 'The key in wp-config.php is not complete. Copy it again from Veycord.', 'veycord-sentinel' ) );
	}
	return array( 'url' => $url, 'token' => $token, 'source' => $source );
}

function veycord_sentinel_render_connection_help() {
	$configured = ! is_wp_error( veycord_sentinel_configuration() );
	if ( $configured ) {
		echo '<p>' . esc_html__( 'Your address and key are in wp-config.php. The key is never stored in the WordPress database or shown here.', 'veycord-sentinel' ) . '</p>';
	} else {
		echo '<p>' . esc_html__( 'Connect this site in three steps. The key is never entered or stored on this page.', 'veycord-sentinel' ) . '</p>';
		echo '<ol><li>' . esc_html__( 'In Veycord, open Get started, choose WordPress and create a key.', 'veycord-sentinel' ) . '</li>';
		echo '<li>' . esc_html__( 'Open wp-config.php on your server and paste the lines Veycord shows you above the line that says to stop editing. They look like this:', 'veycord-sentinel' );
		echo '<pre><code>' . esc_html( "define( 'VEYCORD_SENTINEL_URL', 'https://app.veycordsentinel.com/api/collector/v1/events' );\ndefine( 'VEYCORD_SENTINEL_TOKEN', 'PASTE-YOUR-KEY-HERE' );" ) . '</code></pre></li>';
		echo '<li>' . esc_html__( 'Reload this page, allow sending below and save. A test event is sent right away. If you run your own Sentinel server, use its address instead.', 'veycord-sentinel' ) . '</li></ol>';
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
		esc_html__( 'Send sign-ins and important site changes to my Veycord workspace. Never passwords, usernames or visitor addresses.', 'veycord-sentinel' )
	);
	if ( $disabled ) {
		echo '<p class="description">' . esc_html( $config->get_error_message() ) . '</p>';
	}
}

function veycord_sentinel_render_link_field() {
	printf(
		'<label><input type="checkbox" name="%1$s[link_enabled]" value="1" %2$s> %3$s</label>',
		esc_attr( VEYCORD_SENTINEL_OPTION ),
		checked( veycord_sentinel_is_link_enabled(), true, false ),
		esc_html__( 'Let Veycord see which events belong together.', 'veycord-sentinel' )
	);
	echo '<p class="description">' . esc_html__( 'Veycord can then warn you when a guessed password worked, and show what that person changed. Each event gets two scrambled codes: one for the account and one for the visitor. They never contain a name or an address, and the secret that makes them stays on this site. They can still count as personal information, so mention them in your privacy policy.', 'veycord-sentinel' ) . '</p>';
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
			if ( ! empty( $status['last_error'] ) ) {
				echo esc_html__( 'Veycord is not receiving events. The reason is under Delivery status below.', 'veycord-sentinel' );
			} elseif ( ! empty( $status['last_success'] ) ) {
				echo esc_html__( 'Connected to Veycord.', 'veycord-sentinel' );
			} else {
				echo esc_html__( 'Sending is on. Nothing has been sent yet.', 'veycord-sentinel' );
			}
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
			<div class="notice notice-error inline"><p role="status"><?php echo esc_html( $status['last_error'] ); ?></p></div>
		<?php endif; ?>
		<?php if ( ! empty( $status['dropped'] ) ) : ?>
			<p><?php printf( esc_html__( 'Events dropped because the queue was full or busy, or because Sentinel could not accept them: %d. These events cannot be recovered from the plugin.', 'veycord-sentinel' ), absint( $status['dropped'] ) ); ?></p>
		<?php endif; ?>
		<form action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" method="post">
			<input type="hidden" name="action" value="veycord_sentinel_test">
			<?php wp_nonce_field( 'veycord_sentinel_test' ); ?>
			<?php submit_button( __( 'Send a test event', 'veycord-sentinel' ), 'secondary', 'submit', false ); ?>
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
	veycord_sentinel_queue_event( 'A sign-in attempt failed', 'medium', 'authentication', 'login_failed', 'failure', veycord_sentinel_account_named( $username ) );
}

/**
 * The account that a failed sign-in was for, or 0. What was typed is only looked up and never kept, because people
 * sometimes type their password in the wrong field.
 */
function veycord_sentinel_account_named( $username ) {
	if ( ! is_string( $username ) || '' === $username || ! veycord_sentinel_is_link_enabled() ) {
		return 0;
	}
	$user = get_user_by( 'login', $username );
	if ( ! $user && is_email( $username ) ) {
		$user = get_user_by( 'email', $username );
	}
	return $user ? (int) $user->ID : 0;
}

function veycord_sentinel_login_succeeded( $username, $user ) {
	veycord_sentinel_queue_event( 'A sign-in succeeded', 'low', 'authentication', 'login_succeeded', 'success', $user instanceof WP_User ? (int) $user->ID : 0 );
}

function veycord_sentinel_password_reset( $user, $new_pass ) {
	veycord_sentinel_queue_event( 'An account password was reset', 'medium', 'account', 'password_reset', 'success', $user instanceof WP_User ? (int) $user->ID : 0 );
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

/**
 * With everything that still waits, because the sign-in just before it may be what matters. When that fails, the
 * report goes on its own: one bad event must not hold it back. Veycord ignores events that it already has.
 */
function veycord_sentinel_report_deactivation() {
	$config = veycord_sentinel_configuration();
	$queue  = veycord_sentinel_fresh_list( VEYCORD_SENTINEL_QUEUE_OPTION );
	$event  = end( $queue );
	if ( ! veycord_sentinel_is_enabled() || is_wp_error( $config ) || ! $event || 'monitoring_deactivated' !== $event['attributes']['action'] ) {
		return;
	}
	$sent   = array_values( $queue );
	$result = veycord_sentinel_post_events( $config, $sent );
	if ( 202 !== (int) wp_remote_retrieve_response_code( $result ) && count( $sent ) > 1 ) {
		$sent   = array( $event );
		$result = veycord_sentinel_post_events( $config, $sent );
	}
	if ( is_wp_error( $result ) || 202 !== (int) wp_remote_retrieve_response_code( $result ) || ! veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_QUEUE_LOCK, 100 ) ) {
		return;
	}
	$sent_ids = array_column( $sent, 'eventId' );
	try {
		update_option( VEYCORD_SENTINEL_QUEUE_OPTION, array_values( array_filter( veycord_sentinel_fresh_list( VEYCORD_SENTINEL_QUEUE_OPTION ), function ( $item ) use ( $sent_ids ) {
			return ! isset( $item['eventId'] ) || ! in_array( $item['eventId'], $sent_ids, true );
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

/** A keyed hash. Without this site's secret nobody can test whether a code belongs to a certain account or address. */
function veycord_sentinel_code( $kind, $value ) {
	return substr( hash_hmac( 'sha256', 'veycord|' . $kind . '|' . $value, wp_salt( 'auth' ) ), 0, 32 );
}

/**
 * The network address of the visitor, or an empty string when it says nothing about who that is. Headers such as
 * X-Forwarded-For are used only when the site owner names one in wp-config.php, because any visitor can write them.
 */
function veycord_sentinel_visitor_address() {
	$name = 'REMOTE_ADDR';
	if ( defined( 'VEYCORD_SENTINEL_VISITOR_HEADER' ) ) {
		$chosen = constant( 'VEYCORD_SENTINEL_VISITOR_HEADER' );
		if ( ! in_array( $chosen, array( 'REMOTE_ADDR', 'HTTP_CF_CONNECTING_IP', 'HTTP_X_REAL_IP', 'HTTP_TRUE_CLIENT_IP' ), true ) ) {
			return '';
		}
		$name = $chosen;
	} else {
		// These mean that a proxy stands in between. Its address would make strangers look like one visitor.
		foreach ( array( 'HTTP_X_FORWARDED_FOR', 'HTTP_FORWARDED', 'HTTP_CF_CONNECTING_IP', 'HTTP_X_REAL_IP', 'HTTP_TRUE_CLIENT_IP' ) as $header ) {
			if ( ! empty( $_SERVER[ $header ] ) ) {
				return '';
			}
		}
	}
	$address = isset( $_SERVER[ $name ] ) && is_string( $_SERVER[ $name ] ) ? trim( sanitize_text_field( wp_unslash( $_SERVER[ $name ] ) ) ) : '';
	// An IPv4 address can be written as an IPv6 one. All of those start alike, so they would share one code.
	$packed = filter_var( $address, FILTER_VALIDATE_IP ) ? inet_pton( $address ) : false;
	if ( is_string( $packed ) && 16 === strlen( $packed ) && str_repeat( "\0", 10 ) . "\xff\xff" === substr( $packed, 0, 12 ) ) {
		$address = (string) inet_ntop( substr( $packed, 12 ) );
	}
	// Behind a proxy every visitor has a private address, and strangers would look like one person.
	if ( ! filter_var( $address, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE ) ) {
		return '';
	}
	if ( false === strpos( $address, ':' ) ) {
		return $address;
	}
	// One home or phone moves around inside a /64.
	$packed = inet_pton( $address );
	return false === $packed ? '' : bin2hex( substr( $packed, 0, 8 ) );
}

/** Who caused this event, in codes. Something WordPress does by itself has neither. */
function veycord_sentinel_link_codes( $user_id ) {
	$codes = array();
	$user_id = null === $user_id ? get_current_user_id() : (int) $user_id;
	if ( $user_id > 0 ) {
		$codes['personCode'] = veycord_sentinel_code( 'person', $user_id );
	}
	$address = veycord_sentinel_visitor_address();
	if ( '' !== $address ) {
		$codes['visitorCode'] = veycord_sentinel_code( 'visitor', $address );
	}
	return $codes;
}

/** $user_id is who did it, when that is not the account signed in to this request. 0 means unknown. */
function veycord_sentinel_queue_event( $event_name, $severity, $category, $action, $outcome, $user_id = null ) {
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
		// To the millisecond, so events within one second keep their order.
		'timestamp' => ( new DateTimeImmutable( 'now', new DateTimeZone( 'UTC' ) ) )->format( 'Y-m-d\TH:i:s.v\Z' ),
		'event'     => $event_name,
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
	// Failed sign-ins are easy to cause in numbers, so they give way. Anything else waits about a second for its turn.
	if ( ! veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_QUEUE_LOCK, 'login_failed' === $action ? 20 : 100 ) ) {
		veycord_sentinel_increment_dropped();
		veycord_sentinel_schedule_flush( 60 );
		return;
	}
	try {
		if ( $local_enabled ) {
			$history = veycord_sentinel_fresh_list( VEYCORD_SENTINEL_HISTORY_OPTION );
			$history[] = $event;
			update_option( VEYCORD_SENTINEL_HISTORY_OPTION, veycord_sentinel_make_room( $history ), false );
		}
		if ( $send_enabled ) {
			$queue = veycord_sentinel_fresh_list( VEYCORD_SENTINEL_QUEUE_OPTION );
			// Only in what is sent. The list on this site has no use for them.
			if ( veycord_sentinel_is_link_enabled() ) {
				$event['attributes'] = array_merge( $event['attributes'], veycord_sentinel_link_codes( $user_id ) );
			}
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
		veycord_sentinel_schedule_flush( 15 );
	}
}

/**
 * Anyone can cause failed sign-ins, so the oldest of those make room first. Otherwise a flood of them
 * could push out the one record that matters, such as a new account or plugin.
 */
function veycord_sentinel_make_room( $events ) {
	while ( count( $events ) > VEYCORD_SENTINEL_MAX_QUEUE ) {
		$made_up = null;
		$failed = null;
		foreach ( $events as $index => $event ) {
			if ( ! isset( $event['attributes']['action'] ) || 'login_failed' !== $event['attributes']['action'] ) {
				continue;
			}
			$failed = null === $failed ? $index : $failed;
			// An attempt on a name that does not exist goes before one on a real account.
			if ( empty( $event['attributes']['personCode'] ) ) {
				$made_up = $index;
				break;
			}
		}
		array_splice( $events, $made_up ?? $failed ?? 0, 1 );
	}
	return $events;
}

/**
 * The same way WordPress locks its own updates. add_option() cannot do this: after one refusal it answers from memory,
 * so trying again never helps, and two requests can both be told that they were first.
 */
function veycord_sentinel_acquire_lock( $name, $attempts = 1 ) {
	global $wpdb;
	for ( $attempt = 0; $attempt < $attempts; $attempt++ ) {
		if ( $attempt > 0 ) {
			usleep( 10000 );
		}
		if ( $wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO `$wpdb->options` ( `option_name`, `option_value`, `autoload` ) VALUES (%s, %s, 'no')", $name, time() ) ) ) {
			return true;
		}
		// Left behind by a request that was cut off. Only this old one, not one that somebody has just taken.
		$locked_at = $wpdb->get_var( $wpdb->prepare( "SELECT option_value FROM `$wpdb->options` WHERE option_name = %s", $name ) );
		if ( null !== $locked_at && time() - (int) $locked_at > 30 ) {
			$wpdb->query( $wpdb->prepare( "DELETE FROM `$wpdb->options` WHERE option_name = %s AND option_value = %s", $name, $locked_at ) );
		}
	}
	return false;
}

/** A list as it is now. This request may remember it from before it was its turn, and would undo what others added. */
function veycord_sentinel_fresh_list( $name ) {
	wp_cache_delete( $name, 'options' );
	wp_cache_delete( 'notoptions', 'options' );
	$list = get_option( $name, array() );
	return is_array( $list ) ? $list : array();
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
	// An event can have waited since before the key changed, and an old name would hold up everything behind it.
	foreach ( $events as $index => $event ) {
		unset( $events[ $index ]['source'] );
		// It can also have waited since before the site owner switched attack stories off.
		if ( ! veycord_sentinel_is_link_enabled() ) {
			unset( $events[ $index ]['attributes']['personCode'], $events[ $index ]['attributes']['visitorCode'] );
		}
		if ( '' !== $config['source'] ) {
			$events[ $index ]['source'] = $config['source'];
		}
	}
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
		$queue  = veycord_sentinel_fresh_list( VEYCORD_SENTINEL_QUEUE_OPTION );
		if ( is_wp_error( $config ) || empty( $queue ) ) {
			return;
		}
		$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
		$size  = is_array( $status ) && ! empty( $status['batch'] ) ? absint( $status['batch'] ) : VEYCORD_SENTINEL_MAX_QUEUE;
		$batch = array_slice( $queue, 0, $size );
		$result = veycord_sentinel_post_events( $config, $batch );
		if ( is_wp_error( $result ) ) {
			veycord_sentinel_set_delivery_error( __( 'Veycord could not be reached. The events are kept and sent again.', 'veycord-sentinel' ) );
			veycord_sentinel_schedule_flush( 60 );
			return;
		}
		$code = (int) wp_remote_retrieve_response_code( $result );
		if ( 202 !== $code ) {
			$message = in_array( $code, array( 408, 429, 500, 502, 503, 504 ), true )
				? __( 'Veycord is busy. The events are kept and sent again.', 'veycord-sentinel' )
				: veycord_sentinel_refusal( $result );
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
		if ( veycord_sentinel_acquire_lock( VEYCORD_SENTINEL_QUEUE_LOCK, 100 ) ) {
			try {
				$current = veycord_sentinel_fresh_list( VEYCORD_SENTINEL_QUEUE_OPTION );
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

/** Why the server said no, in its own words: it names what to change and never repeats what was sent. */
function veycord_sentinel_refusal( $result ) {
	$code = (int) wp_remote_retrieve_response_code( $result );
	if ( 401 === $code ) {
		return __( 'Veycord does not recognise the key. It is incomplete or has ended. Create a new one under Sources in Veycord.', 'veycord-sentinel' );
	}
	$body   = json_decode( wp_remote_retrieve_body( $result ), true );
	$reason = isset( $body['error']['message'] ) && is_string( $body['error']['message'] ) ? substr( sanitize_text_field( $body['error']['message'] ), 0, 300 ) : '';
	/* translators: 1: HTTP status code, 2: reason given by the server. */
	return trim( sprintf( __( 'Veycord did not accept the events (%1$d). %2$s', 'veycord-sentinel' ), $code, $reason ) );
}

/** Sends one test event now and remembers the outcome for the settings page. */
function veycord_sentinel_check_connection() {
	$config = veycord_sentinel_configuration();
	if ( is_wp_error( $config ) ) {
		return false;
	}
	$event = array(
		'eventId'    => wp_generate_uuid4(),
		'timestamp'  => gmdate( 'c' ),
		'event'      => 'Veycord connection test',
		'host'       => substr( (string) wp_parse_url( home_url(), PHP_URL_HOST ), 0, 255 ),
		'severity'   => 'low',
		'outcome'    => 'Success',
		'attributes' => array( 'application' => 'wordpress', 'synthetic' => true, 'purpose' => 'connection-check' ),
	);
	if ( '' === $event['host'] ) {
		$event['host'] = 'wordpress-site';
	}
	$result = veycord_sentinel_post_events( $config, array( $event ) );
	if ( is_wp_error( $result ) ) {
		veycord_sentinel_set_delivery_error( __( 'Veycord could not be reached. Check the address in wp-config.php, and that your host allows outgoing requests.', 'veycord-sentinel' ) );
		return false;
	}
	if ( 202 !== (int) wp_remote_retrieve_response_code( $result ) ) {
		veycord_sentinel_set_delivery_error( veycord_sentinel_refusal( $result ) );
		return false;
	}
	$status = get_option( VEYCORD_SENTINEL_STATUS_OPTION, array() );
	$status = is_array( $status ) ? $status : array();
	$status['last_success'] = gmdate( 'Y-m-d H:i:s' );
	unset( $status['last_error'] );
	update_option( VEYCORD_SENTINEL_STATUS_OPTION, $status, false );
	return true;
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
	$success = veycord_sentinel_check_connection();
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
