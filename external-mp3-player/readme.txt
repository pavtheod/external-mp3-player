=== External MP3 Player ===
Requires at least: 6.0
Requires PHP: 7.4
Stable tag: 4.2.0
License: GPLv2 or later

Live stream player and MP3 archive playlists for WordPress.

== Installation ==
1. Plugins → Add New → Upload Plugin → external-mp3-player.zip → Install → Activate.
2. Open Settings → External MP3 Player and check that your MP3 folder was found.
3. Copy one of the shortcodes into a page.

== Changelog ==
= 4.2.0 =
* New option, off by default: a bar keeps the live stream playing while the listener visits other pages of the site.
* New optional shortcode setting for live streams: label="English", a short name for the list in the bar.
* Saving the settings also clears the site's WP Rocket cache, if WP Rocket is installed.

= 4.1.1 =
* The phone's lock screen also shows "Reconnecting…" while the signal is lost.

= 4.1.0 =
* Live player: when the signal is lost, it reconnects by itself and shows "Reconnecting…".
* New settings: seconds of silence before returning to live, and how long to keep trying.
* The settings page has a separate tab with your MP3 folders.

= 4.0.1 =
* Multisite: the automatic web address of the MP3 folder is now correct on every site of the network.

= 4.0.0 =
* First public version.
* New settings page for the MP3 folder.
* Automatic updates from GitHub.
