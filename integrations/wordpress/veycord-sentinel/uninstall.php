<?php

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

delete_option( 'veycord_sentinel_settings' );
delete_option( 'veycord_sentinel_local_history' );
delete_option( 'veycord_sentinel_event_queue' );
delete_option( 'veycord_sentinel_delivery_status' );
delete_option( 'veycord_sentinel_queue_lock' );
delete_option( 'veycord_sentinel_flush_lock' );
wp_clear_scheduled_hook( 'veycord_sentinel_flush_queue' );
