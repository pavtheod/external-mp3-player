<?php
/**
 * Plugin Name:       External MP3 Player
 * Plugin URI:        https://github.com/pavtheod/external-mp3-player
 * Description:       Live stream player and MP3 archive playlists for WordPress.
 * Version:           4.2.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            Pavlos Theodorou
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 * Update URI:        https://github.com/pavtheod/external-mp3-player
 * Text Domain:       external-mp3-player
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit; // Prevent direct file access
}

define( 'EMP_VERSION', '4.2.0' );

// getID3 reads the track titles. WordPress or another plugin may already
// have loaded its own copy, so check first to avoid loading it twice.
if ( ! class_exists( 'getID3', false ) && file_exists( plugin_dir_path( __FILE__ ) . 'getid3/getid3.php' ) ) {
    require_once plugin_dir_path( __FILE__ ) . 'getid3/getid3.php';
}

require_once plugin_dir_path( __FILE__ ) . 'includes/settings.php';

// Automatic updates from the GitHub releases (Plugin Update Checker, MIT).
// Loaded only in the admin area and in scheduled tasks, never on public pages.
if ( is_admin() || wp_doing_cron() || ( defined( 'WP_CLI' ) && WP_CLI ) ) {
    require_once plugin_dir_path( __FILE__ ) . 'vendor/plugin-update-checker/plugin-update-checker.php';
    $emp_update_checker = \YahnisElsts\PluginUpdateChecker\v5\PucFactory::buildUpdateChecker(
        'https://github.com/pavtheod/external-mp3-player/',
        __FILE__,
        'external-mp3-player'
    );
    // Use only the attached external-mp3-player.zip, not GitHub's "Source code".
    $emp_update_checker->getVcsApi()->enableReleaseAssets(
        '/^external-mp3-player\.zip$/i',
        \YahnisElsts\PluginUpdateChecker\v5p7\Vcs\Api::REQUIRE_RELEASE_ASSETS
    );
}

// -------------------------------------------------------------------------
// ASSETS
// -------------------------------------------------------------------------

/**
 * Enqueue front-end assets.
 */
function emp_enqueue_assets() {
    $plugin_url = plugin_dir_url( __FILE__ );

    // The version changes with every release, so browsers fetch the new files.
    $assets_version = EMP_VERSION;

    wp_enqueue_style(
        'external-mp3-player',
        $plugin_url . 'assets/external-mp3-player.css',
        array(),
        $assets_version
    );

    wp_enqueue_script(
        'external-mp3-player',
        $plugin_url . 'assets/external-mp3-player.js',
        array( 'jquery' ),
        $assets_version,
        true
    );

    $settings  = emp_get_settings();
    $js_config = array(
        'maxSilence'   => $settings['max_silence'],
        'retryMinutes' => $settings['retry_minutes'],
    );

    // The bar that keeps playing between pages (off unless chosen in Settings)
    if ( emp_bar_is_on() ) {
        $js_config['keepPlaying'] = true;
        wp_enqueue_script(
            'external-mp3-player-bar',
            $plugin_url . 'assets/persistent-bar.js',
            array( 'external-mp3-player' ),
            $assets_version,
            true
        );
    }

    wp_add_inline_script(
        'external-mp3-player',
        'window.empSettings = ' . wp_json_encode( $js_config ) . ';',
        'before'
    );
}
add_action( 'wp_enqueue_scripts', 'emp_enqueue_assets' );

/**
 * Should this visitor get the bar on this page?
 *
 * @return bool
 */
function emp_bar_is_on() {
    $settings = emp_get_settings();

    if ( 'everyone' !== $settings['keep_playing']
        && ! ( 'admins' === $settings['keep_playing'] && current_user_can( 'manage_options' ) ) ) {
        return false;
    }

    // Stay out of the Customizer and of visual page editors.
    // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- only checks the kind of page.
    return ! is_customize_preview() && ! isset( $_GET['fb-edit'] ) && ! isset( $_GET['builder'] );
}

// WP Rocket "Delay JavaScript": the bar must be ready before the first tap.
add_filter(
    'rocket_delay_js_exclusions',
    function ( $list ) {
        $list = (array) $list;
        if ( 'off' !== emp_get_settings()['keep_playing'] ) {
            $list[] = 'external-mp3-player/assets/persistent-bar.js';
        }
        return $list;
    }
);

// -------------------------------------------------------------------------
// HELPER FUNCTIONS
// -------------------------------------------------------------------------

/**
 * Scan a directory for MP3 files and return an array with url + title.
 *
 * @param string $directory Absolute path to directory.
 * @param string $url_base  Base URL corresponding to the directory.
 * @return array
 */
function emp_get_mp3_files( $directory, $url_base ) {
    $mp3_files = array();

    // Check if class exists to prevent fatal errors if getID3 is missing
    if ( ! class_exists( 'getID3' ) ) {
        return array();
    }

    if ( is_dir( $directory ) ) {
        $files  = scandir( $directory );
        $getID3 = new getID3();

        foreach ( $files as $file ) {
            // Skip current/parent directories
            if ( '.' === $file || '..' === $file ) {
                continue;
            }

            // Check extension
            if ( strtolower( pathinfo( $file, PATHINFO_EXTENSION ) ) !== 'mp3' ) {
                continue;
            }

            $file_path = trailingslashit( $directory ) . $file;
            if ( ! is_readable( $file_path ) ) {
                continue;
            }

            // Analyze the MP3 file.
            $file_info = $getID3->analyze( $file_path );
            getid3_lib::CopyTagsToComments( $file_info );

            // Determine Title (ID3 tag or filename).
            // Use the plain-text 'comments' value, NOT 'comments_html':
            // the html variant is already encoded by getID3 and would be
            // double-encoded by esc_html() at output (e.g. "&amp;").
            $title = basename( $file );
            if ( ! empty( $file_info['comments']['title'][0] ) ) {
                $title = $file_info['comments']['title'][0];
            }

            $mp3_files[] = array(
                'url'   => trailingslashit( $url_base ) . rawurlencode( $file ),
                'title' => $title,
            );
        }
    }

    return $mp3_files;
}

// -------------------------------------------------------------------------
// SHORTCODES
// -------------------------------------------------------------------------

/**
 * Shortcode callback: playlist of MP3 files from one or more subfolders.
 *
 * Usage: [external_mp3_playlist folder="/folder1/,/folder2/"]
 */
function emp_generate_playlist( $atts ) {
    $atts = shortcode_atts(
        array(
            'folder' => '',
        ),
        $atts,
        'external_mp3_playlist'
    );

    $main_folder = emp_get_main_folder();
    $base_url    = emp_get_base_url();

    // 1. Safety Check: Ensure main folder is configured
    if ( ! is_dir( $main_folder ) ) {
        if ( current_user_can( 'manage_options' ) ) {
            return '<p style="color:red;">The MP3 folder was not found. Please check Settings &rarr; External MP3 Player. (Only administrators see this message.)</p>';
        }
        return '';
    }

    $folder_list    = array_filter( array_map( 'trim', explode( ',', $atts['folder'] ) ) );
    $all_mp3_files  = array();
    $main_real_path = realpath( $main_folder );

    foreach ( $folder_list as $subfolder ) {
        // 2. Security: Clean up input path
        // Remove ./ and ../ to prevent traversal attacks
        $safe_subfolder = str_replace( array( '../', '..\\', './', '.\\' ), '', $subfolder );
        $safe_subfolder = ltrim( $safe_subfolder, '/\\' );

        // Construct full path
        $full_path_candidate = trailingslashit( $main_folder ) . $safe_subfolder;
        $real_path_candidate = realpath( $full_path_candidate );

        // 3. Security: Verify the folder is actually INSIDE the main folder.
        // Note: comparing against the trailing-slashed base prevents sibling
        // folders like "audio_mp3_private" from passing a plain prefix check.
        if ( false === $real_path_candidate
            || ( $real_path_candidate !== $main_real_path
                && strpos( $real_path_candidate . '/', trailingslashit( $main_real_path ) ) !== 0 ) ) {
            continue; // Skip invalid or malicious paths
        }

        // Calculate URL
        // We calculate relative path from main folder to correct URL mismatches.
        // Each path segment is rawurlencoded so folder names with spaces or
        // special characters produce valid URLs (filenames are encoded later).
        $relative_path = substr( $real_path_candidate, strlen( $main_real_path ) );
        $relative_path = ltrim( str_replace( '\\', '/', $relative_path ), '/' );

        if ( '' !== $relative_path ) {
            $encoded_path = implode( '/', array_map( 'rawurlencode', explode( '/', $relative_path ) ) );
            $full_url     = trailingslashit( $base_url ) . $encoded_path;
        } else {
            $full_url = untrailingslashit( $base_url );
        }
        
        // Scan files
        $files = emp_get_mp3_files( $real_path_candidate, $full_url );
        
        if ( ! empty( $files ) ) {
            $all_mp3_files = array_merge( $all_mp3_files, $files );
        }
    }

    if ( empty( $all_mp3_files ) ) {
        return '<p class="emp-no-files">No MP3 files found in the specified directories.</p>';
    }

    // 4. Render HTML
    // Note: removed unused data-emp-playlist attribute for performance
    $html  = '<div class="emp-playlist-wrapper">';
    $html .= '<audio class="external-mp3-player emp-audio-player" controls></audio>';
    $html .= '<div class="emp-playlist-container">';
    $html .= '<ul>';

    foreach ( $all_mp3_files as $file ) {
        $html .= sprintf(
            '<li class="emp-track-item" data-emp-src="%s">%s</li>',
            esc_url( $file['url'] ),
            esc_html( $file['title'] )
        );
    }

    $html .= '</ul>';
    $html .= '</div>'; // .emp-playlist-container
    $html .= '</div>'; // .emp-playlist-wrapper

    return $html;
}
add_shortcode( 'external_mp3_playlist', 'emp_generate_playlist' );

/**
 * Shortcode for a live stream player.
 *
 * Usage: [external_mp3_live stream_url="https://example.com/stream" autoplay="false" title="My Radio"]
 */
function emp_live_stream_shortcode( $atts ) {
    $atts = shortcode_atts(
        array(
            'stream_url' => '',
            'autoplay'   => 'false',
            'title'      => '',
            'label'      => '',
        ),
        $atts,
        'external_mp3_live'
    );

    if ( empty( $atts['stream_url'] ) ) {
        return '<p>Please provide a live stream URL.</p>';
    }

    $autoplay_attr = ( $atts['autoplay'] === 'true' ) ? 'true' : 'false';

    // Title for the phone's lock-screen / system media controls
    $title_attr = ( $atts['title'] !== '' ) ? ' data-emp-title="' . esc_attr( $atts['title'] ) . '"' : '';

    // Short name for the stream list in the bar, for example a language
    if ( $atts['label'] !== '' ) {
        $title_attr .= ' data-emp-label="' . esc_attr( $atts['label'] ) . '"';
    }

    // Outer wrapper
    $html  = '<div class="emp-live-stream-block">';

    // The Player
    $html .= '<div class="emp-live-stream-player" data-emp-autoplay="' . esc_attr( $autoplay_attr ) . '"' . $title_attr . '>';
    $html .= '<audio class="emp-live-audio" src="' . esc_url( $atts['stream_url'] ) . '" preload="none"></audio>';
    $html .= '<div class="player-controls">';
    $html .= '<button type="button" class="play-pause-btn"><span class="icon">&#9658;</span></button>';
    $html .= '<input type="range" class="volume-slider" min="0" max="1" step="0.01" value="1">';
    $html .= '<span class="live-timer">LIVE</span>';
    $html .= '</div>'; // .player-controls
    $html .= '</div>'; // .emp-live-stream-player

    // Optional title BELOW the player
    if ( $atts['title'] !== '' ) {
        $html .= '<div class="emp-live-title">' . esc_html( $atts['title'] ) . '</div>';
    }

    $html .= '</div>'; // .emp-live-stream-block

    return $html;
}
add_shortcode( 'external_mp3_live', 'emp_live_stream_shortcode' );