<?php
/**
 * Runs only when the plugin is deleted. Removes its settings.
 * MP3 files are never touched.
 */

if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
    exit;
}

delete_option( 'emp_settings' );
delete_site_option( 'external_updates-external-mp3-player' );
