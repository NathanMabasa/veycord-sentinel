<?php

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
	exit;
}

function veycord_sentinel_remove_site_data() {
	foreach ( array( 'settings', 'local_history', 'event_queue', 'delivery_status', 'queue_lock', 'flush_lock' ) as $veycord_sentinel_name ) {
		delete_option( 'veycord_sentinel_' . $veycord_sentinel_name );
	}
	wp_clear_scheduled_hook( 'veycord_sentinel_flush_queue' );
}

if ( is_multisite() ) {
	foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $veycord_sentinel_site ) {
		switch_to_blog( $veycord_sentinel_site );
		veycord_sentinel_remove_site_data();
		restore_current_blog();
	}
} else {
	veycord_sentinel_remove_site_data();
}
