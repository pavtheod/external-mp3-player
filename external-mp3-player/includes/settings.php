<?php
/**
 * Settings page: MP3 folder and live player.
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

/**
 * Saved settings. An empty folder or address means "automatic".
 *
 * @return array
 */
function emp_get_settings() {
    $saved = get_option( 'emp_settings', array() );
    $saved = is_array( $saved ) ? $saved : array();
    return array(
        'folder'        => isset( $saved['folder'] ) ? (string) $saved['folder'] : '',
        'url'           => isset( $saved['url'] ) ? (string) $saved['url'] : '',
        'max_silence'   => emp_clean_number( isset( $saved['max_silence'] ) ? $saved['max_silence'] : '', 5, 120, 15 ),
        'retry_minutes' => emp_clean_number( isset( $saved['retry_minutes'] ) ? $saved['retry_minutes'] : '', 1, 60, 5 ),
        'keep_playing'  => emp_clean_choice( isset( $saved['keep_playing'] ) ? $saved['keep_playing'] : '' ),
    );
}

/**
 * Who gets the bar that keeps playing between pages. Anything unknown is off.
 *
 * @param mixed $value Value to check.
 * @return string
 */
function emp_clean_choice( $value ) {
    return in_array( $value, array( 'admins', 'everyone' ), true ) ? $value : 'off';
}

/** Saved pages still contain the old settings: clear this site's WP Rocket cache. */
function emp_clear_page_cache() {
    if ( function_exists( 'rocket_clean_domain' ) ) {
        rocket_clean_domain();
    }
}
add_action( 'add_option_emp_settings', 'emp_clear_page_cache' );
add_action( 'update_option_emp_settings', 'emp_clear_page_cache' );

/**
 * Whole number within limits, or the default when nothing valid is given.
 *
 * @param mixed $value   Value to check.
 * @param int   $min     Smallest allowed.
 * @param int   $max     Largest allowed.
 * @param int   $default Used for empty or invalid values.
 * @return int
 */
function emp_clean_number( $value, $min, $max, $default ) {
    if ( ! is_numeric( $value ) ) {
        return $default;
    }
    return (int) max( $min, min( $max, round( (float) $value ) ) );
}

/** Automatic folder: "audio_mp3", next to the WordPress files. */
function emp_default_folder() {
    return trailingslashit( wp_normalize_path( ABSPATH ) ) . 'audio_mp3/';
}

/**
 * Automatic address of the folder above. In a multisite network all sites
 * share the same folder, so the address is always that of the main site.
 */
function emp_default_url() {
    return trailingslashit( network_site_url( '/audio_mp3' ) );
}

/**
 * Folder on the server. Order: wp-config.php constant, settings, automatic.
 *
 * @return string
 */
function emp_get_main_folder() {
    if ( defined( 'EMP_MAIN_FOLDER' ) ) {
        return EMP_MAIN_FOLDER;
    }
    $settings = emp_get_settings();
    return '' !== $settings['folder'] ? $settings['folder'] : emp_default_folder();
}

/**
 * Web address of the folder. Same order as above.
 *
 * @return string
 */
function emp_get_base_url() {
    if ( defined( 'EMP_BASE_URL' ) ) {
        return EMP_BASE_URL;
    }
    $settings = emp_get_settings();
    return '' !== $settings['url'] ? $settings['url'] : emp_default_url();
}

/**
 * Clean the values before saving.
 *
 * @param mixed $input Submitted values.
 * @return array
 */
function emp_sanitize_settings( $input ) {
    $input  = is_array( $input ) ? $input : array();
    $folder = isset( $input['folder'] ) && is_string( $input['folder'] ) ? sanitize_text_field( $input['folder'] ) : '';
    $url    = isset( $input['url'] ) && is_string( $input['url'] ) ? esc_url_raw( trim( $input['url'] ), array( 'http', 'https' ) ) : '';

    return array(
        'folder'        => '' !== $folder ? trailingslashit( wp_normalize_path( $folder ) ) : '',
        'url'           => '' !== $url ? trailingslashit( $url ) : '',
        'max_silence'   => emp_clean_number( isset( $input['max_silence'] ) ? $input['max_silence'] : '', 5, 120, 15 ),
        'retry_minutes' => emp_clean_number( isset( $input['retry_minutes'] ) ? $input['retry_minutes'] : '', 1, 60, 5 ),
        'keep_playing'  => emp_clean_choice( isset( $input['keep_playing'] ) ? $input['keep_playing'] : '' ),
    );
}

add_action(
    'admin_init',
    function () {
        register_setting(
            'emp_settings_group',
            'emp_settings',
            array(
                'type'              => 'array',
                'sanitize_callback' => 'emp_sanitize_settings',
                'default'           => array(),
            )
        );
    }
);

add_action(
    'admin_menu',
    function () {
        add_options_page( 'External MP3 Player', 'External MP3 Player', 'manage_options', 'external-mp3-player', 'emp_render_settings_page' );
    }
);

add_filter(
    'plugin_action_links_' . plugin_basename( dirname( __DIR__ ) . '/external_mp3_playlist.php' ),
    function ( $links ) {
        array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=external-mp3-player' ) ) . '">Settings</a>' );
        return $links;
    }
);

/**
 * Count MP3 files per folder (path relative to the main folder => files).
 *
 * @param string $folder Main folder.
 * @return array
 */
function emp_count_mp3_files( $folder ) {
    $counts = array();
    try {
        $files = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator( $folder, FilesystemIterator::SKIP_DOTS ),
            RecursiveIteratorIterator::LEAVES_ONLY,
            RecursiveIteratorIterator::CATCH_GET_CHILD
        );
        foreach ( $files as $file ) {
            if ( 'mp3' === strtolower( $file->getExtension() ) ) {
                $name            = '/' . ltrim( wp_normalize_path( $files->getSubPath() ) . '/', '/' );
                $counts[ $name ] = isset( $counts[ $name ] ) ? $counts[ $name ] + 1 : 1;
            }
        }
    } catch ( Exception $e ) {
        return $counts;
    }
    ksort( $counts, SORT_NATURAL | SORT_FLAG_CASE );
    return $counts;
}

/** Print the settings page. */
function emp_render_settings_page() {
    if ( ! current_user_can( 'manage_options' ) ) {
        return;
    }

    $settings      = emp_get_settings();
    $folder        = emp_get_main_folder();
    $folder_found  = is_dir( $folder );
    $counts        = $folder_found ? emp_count_mp3_files( $folder ) : array();
    $folder_locked = defined( 'EMP_MAIN_FOLDER' );
    $url_locked    = defined( 'EMP_BASE_URL' );
    $page_url      = admin_url( 'options-general.php?page=external-mp3-player' );
    // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- only chooses which tab to show.
    $show_files    = isset( $_GET['tab'] ) && 'files' === $_GET['tab'];
    $example       = $counts ? (string) array_key_first( $counts ) : '/my-folder/';
    ?>
    <div class="wrap">
        <h1>External MP3 Player</h1>

        <nav class="nav-tab-wrapper">
            <a href="<?php echo esc_url( $page_url ); ?>" class="nav-tab<?php echo $show_files ? '' : ' nav-tab-active'; ?>">Settings</a>
            <a href="<?php echo esc_url( add_query_arg( 'tab', 'files', $page_url ) ); ?>" class="nav-tab<?php echo $show_files ? ' nav-tab-active' : ''; ?>">MP3 files</a>
        </nav>

        <h2><?php echo $show_files ? 'Your folders' : 'Status'; ?></h2>
        <?php if ( $folder_found && $counts ) : ?>
            <div class="notice notice-success inline"><p><strong>Everything is ready.</strong> Found <?php echo (int) array_sum( $counts ); ?> MP3 files in <code><?php echo esc_html( $folder ); ?></code></p></div>
        <?php elseif ( $folder_found ) : ?>
            <div class="notice notice-warning inline"><p>The folder <code><?php echo esc_html( $folder ); ?></code> exists, but it has no MP3 files yet.</p></div>
        <?php else : ?>
            <div class="notice notice-warning inline"><p>The folder <code><?php echo esc_html( $folder ); ?></code> was not found. You need it only for MP3 playlists. The live player works without it.</p></div>
        <?php endif; ?>

        <?php if ( ! $show_files ) : ?>
        <h2>MP3 folder</h2>
        <p>Leave both fields empty if your MP3 files are in a folder named <code>audio_mp3</code>, next to the WordPress files.</p>
        <form method="post" action="options.php">
            <?php settings_fields( 'emp_settings_group' ); ?>
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row"><label for="emp-folder">Folder on the server</label></th>
                    <td>
                        <input type="text" id="emp-folder" class="large-text code" name="emp_settings[folder]" value="<?php echo esc_attr( $settings['folder'] ); ?>" placeholder="<?php echo esc_attr( emp_default_folder() ); ?>"<?php wp_readonly( $folder_locked ); ?>>
                        <?php if ( $folder_locked ) : ?>
                            <p class="description">This value is set in <code>wp-config.php</code>, so the field above is not used.</p>
                        <?php endif; ?>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="emp-url">Web address of the folder</label></th>
                    <td>
                        <input type="url" id="emp-url" class="large-text code" name="emp_settings[url]" value="<?php echo esc_attr( $settings['url'] ); ?>" placeholder="<?php echo esc_attr( emp_default_url() ); ?>"<?php wp_readonly( $url_locked ); ?>>
                        <?php if ( $url_locked ) : ?>
                            <p class="description">This value is set in <code>wp-config.php</code>, so the field above is not used.</p>
                        <?php endif; ?>
                    </td>
                </tr>
            </table>

            <h2>Live player: lost signal</h2>
            <p>When the signal is lost, for example in a tunnel, the player continues by itself. If a listener presses Stop, it never starts again by itself.</p>
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row"><label for="emp-max-silence">Return to live after</label></th>
                    <td>
                        <input type="number" id="emp-max-silence" class="small-text" name="emp_settings[max_silence]" min="5" max="120" step="1" value="<?php echo (int) $settings['max_silence']; ?>"> seconds of silence
                        <p class="description">Shorter silences: the sound continues from where it stopped, a little behind the live broadcast. Usual value: 15.</p>
                    </td>
                </tr>
                <tr>
                    <th scope="row"><label for="emp-retry-minutes">Keep trying for</label></th>
                    <td>
                        <input type="number" id="emp-retry-minutes" class="small-text" name="emp_settings[retry_minutes]" min="1" max="60" step="1" value="<?php echo (int) $settings['retry_minutes']; ?>"> minutes
                        <p class="description">After that the player stops, and the listener must press Play. Usual value: 5.</p>
                    </td>
                </tr>
            </table>

            <h2>Live player: keep playing between pages</h2>
            <p>After a listener presses Play, a bar stays at the bottom of the screen and the live stream continues while they visit other pages of this site. MP3 playlists are not affected.</p>
            <table class="form-table" role="presentation">
                <tr>
                    <th scope="row">Show the bar to</th>
                    <td>
                        <fieldset>
                            <legend class="screen-reader-text">Show the bar to</legend>
                            <?php
                            $choices = array(
                                'off'      => 'Nobody (off)',
                                'admins'   => 'Administrators only, for testing',
                                'everyone' => 'Everyone',
                            );
                            foreach ( $choices as $value => $text ) :
                                ?>
                                <label><input type="radio" name="emp_settings[keep_playing]" value="<?php echo esc_attr( $value ); ?>"<?php checked( $settings['keep_playing'], $value ); ?>> <?php echo esc_html( $text ); ?></label><br>
                            <?php endforeach; ?>
                        </fieldset>
                        <p class="description">To test, choose the second option and open your site while you are logged in. Visitors will see no change.</p>
                    </td>
                </tr>
            </table>
            <?php submit_button(); ?>
        </form>

        <h2>Shortcodes</h2>
        <p>Copy a shortcode into any page or post.</p>
        <p><strong>Live stream</strong><br>
        <code>[external_mp3_live stream_url="https://example.com/stream" title="My Radio"]</code></p>
        <p>Every Play connects to what is being broadcast at that moment.</p>
        <p>Optional: <code>label="English"</code> gives the stream a short name for the list in the bar. Without it, the list shows the title.</p>
        <p><strong>MP3 playlist</strong><br>
        <code>[external_mp3_playlist folder="<?php echo esc_html( $example ); ?>"]</code></p>
        <p>For more than one folder, separate them with commas: <code>folder="/one/,/two/"</code></p>

        <?php elseif ( $counts ) : ?>
            <table class="widefat striped" style="max-width:600px;margin-top:16px">
                <thead><tr><th>Folder</th><th>MP3 files</th></tr></thead>
                <tbody>
                <?php foreach ( $counts as $name => $count ) : ?>
                    <tr><td><code><?php echo esc_html( $name ); ?></code></td><td><?php echo (int) $count; ?></td></tr>
                <?php endforeach; ?>
                </tbody>
            </table>
        <?php endif; ?>
    </div>
    <?php
}
