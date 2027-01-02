# External MP3 Player

A WordPress plugin with two audio players:

- **Live player**, for a radio or any other live stream.
- **Playlist player**, for MP3 files stored in folders on your server.

## Installation

1. Download `external-mp3-player.zip` from the [latest release](https://github.com/pavtheod/external-mp3-player/releases/latest).
2. In WordPress, go to **Plugins → Add New → Upload Plugin**, choose the file, then install and activate it.
3. Go to **Settings → External MP3 Player** and check the status.

New versions then appear on the WordPress **Plugins** page, like any other plugin.

## Live player

```
[external_mp3_live stream_url="https://example.com/stream" title="My Radio"]
```

| Option | Meaning |
|---|---|
| `stream_url` | The address of the live stream (required) |
| `label` | Short name for the list in the bar, for example `English` |
| `title` | Text shown below the player and on the phone's lock screen |
| `autoplay` | `true` or `false`. Many browsers block autoplay |

It works like a real radio. **Stop** closes the connection. **Play** connects again to what is being broadcast at that moment, and never continues old audio. The same happens with the buttons on the phone's lock screen.

If the signal is lost, for example in a tunnel, the player continues by itself. After more than 15 seconds of silence in total, it reconnects to the live broadcast. Without a signal it keeps trying for 5 minutes. You can change both times in the settings.

### Keep playing between pages

Optional, and off by default. After Play, a bar stays at the bottom of the screen and the stream continues while the listener visits other pages of the same site. Turn it on in the settings, first for administrators only if you want to test it.

Pages open in a frame, so the site must not send the `X-Frame-Options: DENY` header.

## Playlist player

```
[external_mp3_playlist folder="/talks/"]
[external_mp3_playlist folder="/talks/,/music/"]
```

By default, the plugin looks for your folders inside `audio_mp3`, next to the WordPress files. You can choose another place in the settings. Track titles come from the MP3 tags, or from the file name when there is no title.

## Privacy

The plugin collects no data about your visitors. WordPress contacts GitHub only to check for new versions. When a visitor presses Play, their browser connects directly to your stream or MP3 files.

## Requirements

WordPress 6.0 or newer, PHP 7.4 or newer.

## License

[GPL-2.0-or-later](LICENSE). You are free to use, change and share it.

Included libraries: [getID3](https://github.com/JamesHeinrich/getID3) and [Plugin Update Checker](https://github.com/YahnisElsts/plugin-update-checker) (MIT).
