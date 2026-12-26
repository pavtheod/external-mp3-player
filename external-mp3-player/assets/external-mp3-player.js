jQuery(document).ready(function($) {

    // VERSION: 3.9.1
    // Fix:
    // 1. Chrome-safe TRUE LIVE stop/restart on page button
    // 2. Android/Chrome media controls now use the SAME true-live logic
    //    as the page button (no buffered resume after lock-screen pause/play)
    // 3. (3.9) Stop really closes the old stream connection
    // 4. (3.9) The live player holds the media controls only while it is the
    //    active player, so the archive keeps its own normal controls
    // 5. (3.9) Archive and live never play together; the timer is not reset
    //    by a short network interruption
    // 6. (3.9.1) After Stop a short SILENT local sound stays in paused state,
    //    so the phone keeps showing its media controls. It contains no stream
    //    audio: Play always opens a new live connection.

    var empPlayerIdCounter = 0;
    var empMediaSessionOwnerId = null;
    var empSilentAudio = null;
    var empSilentUrl = null;

    function safeSetActionHandler(action, handler) {
        if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setActionHandler !== 'function') {
            return;
        }
        try {
            navigator.mediaSession.setActionHandler(action, handler);
        } catch (e) {}
    }

    function safeSetPlaybackState(state) {
        if (!('mediaSession' in navigator)) {
            return;
        }
        try {
            navigator.mediaSession.playbackState = state;
        } catch (e) {}
    }

    /**
     * Give the system media controls back to the browser, so that the
     * archive player gets its normal pause/resume behaviour.
     */
    function releaseMediaSession() {
        empMediaSessionOwnerId = null;
        dropSilentAudio();
        if (!('mediaSession' in navigator)) {
            return;
        }
        safeSetActionHandler('play', null);
        safeSetActionHandler('pause', null);
        safeSetActionHandler('stop', null);
        try {
            navigator.mediaSession.metadata = null;
        } catch (e) {}
        safeSetPlaybackState('none');
    }

    /**
     * Ten seconds of silence, generated in the browser (no download).
     * Chrome shows media controls only for sounds longer than 5 seconds.
     */
    function getSilentUrl() {
        if (empSilentUrl) {
            return empSilentUrl;
        }

        var rate = 8000;
        var length = rate * 10;
        var buffer = new ArrayBuffer(44 + length);
        var view = new DataView(buffer);

        function writeText(offset, text) {
            for (var i = 0; i < text.length; i++) {
                view.setUint8(offset + i, text.charCodeAt(i));
            }
        }

        // WAV header: PCM, mono, 8-bit
        writeText(0, 'RIFF');
        view.setUint32(4, 36 + length, true);
        writeText(8, 'WAVEfmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, rate, true);
        view.setUint32(28, rate, true);
        view.setUint16(32, 1, true);
        view.setUint16(34, 8, true);
        writeText(36, 'data');
        view.setUint32(40, length, true);
        new Uint8Array(buffer, 44).fill(128); // 128 = silence in 8-bit audio

        empSilentUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
        return empSilentUrl;
    }

    function dropSilentAudio() {
        if (empSilentAudio) {
            var oldSilent = empSilentAudio;
            empSilentAudio = null;
            closeDiscardedAudio(oldSilent);
        }
    }

    /**
     * Keep the phone's media controls visible after Stop.
     * The silent sound must start for a moment to be noticed by the system,
     * and is paused immediately. onReady always runs exactly once.
     */
    function keepMediaControls(onReady) {
        var finished = false;

        function finish() {
            if (!finished) {
                finished = true;
                onReady();
            }
        }

        // Already there (for example Play was pressed without network)
        if (empSilentAudio) {
            finish();
            return;
        }

        try {
            var silent = new Audio(getSilentUrl());
            empSilentAudio = silent;

            silent.addEventListener('playing', function() {
                silent.pause();
                finish();
            });

            var silentPromise = silent.play();
            if (silentPromise && typeof silentPromise.catch === 'function') {
                silentPromise.catch(function() {
                    // Not allowed or interrupted: do not keep a useless element
                    if (empSilentAudio === silent && silent.currentTime === 0 && silent.played.length === 0) {
                        dropSilentAudio();
                    }
                    finish();
                });
            }
        } catch (e) {
            finish();
        }

        // Safety net: the old live connection must always be closed
        setTimeout(finish, 1500);
    }

    /**
     * Close the connection of a live audio element that has already been
     * replaced. Without this the browser keeps downloading the old stream.
     * The element is never used again.
     */
    function closeDiscardedAudio(oldAudio) {
        try {
            oldAudio.pause();
            oldAudio.removeAttribute('src');
            oldAudio.load();
        } catch (e) {}
    }

    /**
     * Helper: Stop all other players except the one being started.
     * Archive players are paused normally.
     * Live players receive a custom stop signal.
     */
    function pauseOtherPlayers(exceptAudio) {

        // 1. Archive players
        $('audio.external-mp3-player').each(function() {
            if (this !== exceptAudio && !$(this).hasClass('emp-live-audio')) {
                this.pause();
                try {
                    this.currentTime = 0;
                } catch (e) {}
            }
        });

        // 2. Live players
        $('audio.emp-live-audio').each(function() {
            if (this !== exceptAudio) {
                $(this).trigger('emp-stop-live');
            }
        });
    }

    /**
     * Initialise all playlist instances (Archive/Library).
     * Behavior: PAUSE / RESUME
     */
    $('.emp-playlist-wrapper').each(function() {
        var $wrapper = $(this);
        var audio    = $wrapper.find('audio.emp-audio-player')[0];
        var $items   = $wrapper.find('li.emp-track-item');

        if (!audio || !$items.length) {
            return;
        }

        var currentIndex = -1;

        function playTrack(index) {
            var $item = $items.eq(index);
            if (!$item.length) {
                return;
            }

            var src = $item.data('emp-src');
            if (!src) {
                return;
            }

            pauseOtherPlayers(audio);

            audio.src = src;
            audio.play().catch(function() {
                // Autoplay may fail; do nothing.
            });

            $items.removeClass('playing');
            $item.addClass('playing');

            currentIndex = index;
        }

        $items.on('click', function() {
            var index = $items.index(this);
            playTrack(index);
        });

        // Also covers the player's own native play button.
        audio.addEventListener('play', function() {
            if (!audio.paused && audio.getAttribute('src')) {
                pauseOtherPlayers(audio);
            }
        });

        audio.addEventListener('ended', function() {
            if (currentIndex < 0) {
                return;
            }
            var nextIndex = currentIndex + 1;
            if (nextIndex < $items.length) {
                playTrack(nextIndex);
            }
        });
    });

    /**
     * Initialise all live stream players.
     * Behavior: TRUE LIVE STOP / FRESH RECONNECT
     */
    $('.emp-live-stream-player').each(function() {
        var $player       = $(this);
        var $initialAudio = $player.find('audio.emp-live-audio').first();
        var $playBtn      = $player.find('.play-pause-btn');
        var $volumeSlider = $player.find('.volume-slider');
        var $timerDisplay = $player.find('.live-timer');

        if (!$initialAudio.length || !$playBtn.length || !$volumeSlider.length || !$timerDisplay.length) {
            return;
        }

        var streamUrl = $initialAudio.attr('src') || '';
        if (!streamUrl) {
            return;
        }

        var audio = $initialAudio[0];

        var timerInterval = null;
        var elapsedSeconds = 0;

        var isStarting = false;
        var isStopping = false;
        var isLivePlaying = false;
        var sessionId = 1;

        var playerId = ++empPlayerIdCounter;

        // Optional metadata sources if present
        var mediaTitle =
            $player.attr('data-emp-title') ||
            $player.data('emp-title') ||
            document.title ||
            'Live Stream';

        var mediaArtist =
            $player.attr('data-emp-artist') ||
            $player.data('emp-artist') ||
            '';

        var mediaAlbum =
            $player.attr('data-emp-album') ||
            $player.data('emp-album') ||
            '';

        function renderPlayButton() {
            $playBtn.html('<span class="icon">&#9658;</span>');
        }

        function renderPauseButton() {
            $playBtn.html('<span class="icon">&#10074;&#10074;</span>');
        }

        function resetTimer() {
            elapsedSeconds = 0;
            $timerDisplay.text('00:00');
        }

        function startTimer() {
            if (timerInterval) {
                clearInterval(timerInterval);
            }

            resetTimer();

            timerInterval = setInterval(function() {
                elapsedSeconds++;
                var minutes = Math.floor(elapsedSeconds / 60);
                var seconds = elapsedSeconds % 60;
                var mm = minutes < 10 ? '0' + minutes : String(minutes);
                var ss = seconds < 10 ? '0' + seconds : String(seconds);
                $timerDisplay.text(mm + ':' + ss);
            }, 1000);
        }

        function stopTimer() {
            if (timerInterval) {
                clearInterval(timerInterval);
                timerInterval = null;
            }
            $timerDisplay.text('LIVE');
        }

        function applyVolume(audioEl) {
            var value = parseFloat($volumeSlider.val());
            if (!isNaN(value)) {
                try {
                    audioEl.volume = value;
                } catch (e) {}
            }
        }

        function setupMediaSession() {
            if (!('mediaSession' in navigator)) {
                return;
            }

            empMediaSessionOwnerId = playerId;

            try {
                if (typeof MediaMetadata !== 'undefined') {
                    navigator.mediaSession.metadata = new MediaMetadata({
                        title: mediaTitle,
                        artist: mediaArtist,
                        album: mediaAlbum
                    });
                }
            } catch (e) {}

            // Make Android/Chrome media controls follow the SAME logic
            // as the page button.
            safeSetActionHandler('play', function() {
                if (empMediaSessionOwnerId !== playerId) {
                    empMediaSessionOwnerId = playerId;
                }
                startLiveSession();
            });

            safeSetActionHandler('pause', function() {
                if (empMediaSessionOwnerId === playerId) {
                    stopLiveSession(true);
                }
            });

            safeSetActionHandler('stop', function() {
                if (empMediaSessionOwnerId === playerId) {
                    stopLiveSession(true);
                }
            });

            // Disable irrelevant transport actions for a true live stream
            safeSetActionHandler('seekbackward', null);
            safeSetActionHandler('seekforward', null);
            safeSetActionHandler('seekto', null);
            safeSetActionHandler('previoustrack', null);
            safeSetActionHandler('nexttrack', null);
        }

        function setMediaSessionPlayingState() {
            setupMediaSession();
            safeSetPlaybackState('playing');
        }

        function setMediaSessionStoppedState(keepVisibleForReplay) {
            if (!('mediaSession' in navigator)) {
                return;
            }

            if (keepVisibleForReplay) {
                // Keep the lock-screen / bottom player available,
                // but route PLAY back into a fresh live session.
                setupMediaSession();
                safeSetPlaybackState('paused');
            } else {
                // Another player is taking over: let go of the controls.
                if (empMediaSessionOwnerId === playerId) {
                    releaseMediaSession();
                }
            }
        }

        /**
         * Create a brand new audio element.
         * withSource=true  => new live session ready to play now
         * withSource=false => empty idle shell after stop
         * keepControls=true => swap in the silent sound before the old
         *                      connection closes, so controls stay visible
         */
        function replaceAudioElement(withSource, keepControls) {
            var oldAudio = audio;
            var $newAudio = $('<audio class="emp-live-audio" preload="none" playsinline></audio>');

            if (withSource) {
                $newAudio.attr('src', streamUrl);
            }

            $player.find('audio.emp-live-audio').first().replaceWith($newAudio);

            audio = $newAudio[0];
            applyVolume(audio);

            sessionId++;
            bindLiveEvents(audio, sessionId);

            if (keepControls) {
                keepMediaControls(function() {
                    closeDiscardedAudio(oldAudio);
                });
            } else {
                closeDiscardedAudio(oldAudio);
            }

            return audio;
        }

        /**
         * Leave player in a clean STOPPED state.
         * No buffered resume path survives.
         */
        function discardCurrentSession(keepControls) {
            isStarting = false;
            isLivePlaying = false;

            renderPlayButton();
            stopTimer();

            // Replace with an empty shell so the next Play is always
            // a fresh live session.
            replaceAudioElement(false, keepControls);
        }

        /**
         * Stop current live session.
         * keepMediaVisibleForReplay=true keeps Android/Chrome controls visible
         * and routes next play into a fresh live reconnect.
         * pausedBySystem=true: a call or another app took the sound, so we
         * must not start even a silent sound (it could interrupt that app).
         */
        function stopLiveSession(keepMediaVisibleForReplay, pausedBySystem) {
            if (isStopping) {
                return;
            }

            isStopping = true;

            try {
                audio.pause();
            } catch (e) {}

            discardCurrentSession(!!keepMediaVisibleForReplay && !pausedBySystem);
            setMediaSessionStoppedState(!!keepMediaVisibleForReplay);

            isStopping = false;
        }

        /**
         * Start a fresh live session.
         * We do NOT reuse the previous stopped audio object.
         */
        function startLiveSession() {
            if (isStarting || isLivePlaying) {
                return;
            }

            isStarting = true;
            isStopping = false;

            // Claim media session first so system controls now belong to this player
            setupMediaSession();

            pauseOtherPlayers(audio);

            var liveAudio = replaceAudioElement(true);
            setMediaSessionPlayingState();

            var playPromise = liveAudio.play();

            if (playPromise && typeof playPromise.then === 'function') {
                playPromise.catch(function() {
                    // Ignore stale promises from old sessions
                    if (liveAudio !== audio) {
                        return;
                    }

                    isStarting = false;
                    discardCurrentSession();
                    setMediaSessionStoppedState(true);
                });
            }
        }

        function bindLiveEvents(audioEl, boundSessionId) {
            $(audioEl).off('.empLive');

            $(audioEl).on('playing.empLive', function() {
                if (boundSessionId !== sessionId) {
                    return;
                }

                // 'playing' also fires after a short network interruption:
                // start the timer only when a new session begins.
                var isNewSession = !isLivePlaying;

                isStarting = false;
                isLivePlaying = true;

                renderPauseButton();
                if (isNewSession) {
                    dropSilentAudio();
                    startTimer();
                }
                setMediaSessionPlayingState();
            });

            // Another player asked this one to stop
            $(audioEl).on('emp-stop-live.empLive', function() {
                if (boundSessionId !== sessionId) {
                    return;
                }
                stopLiveSession(false);
            });

            // Unexpected browser/system pause:
            // convert it to a true STOP state so next Play is a fresh live reconnect.
            $(audioEl).on('pause.empLive', function() {
                if (boundSessionId !== sessionId) {
                    return;
                }

                if (isStopping || isStarting) {
                    return;
                }

                stopLiveSession(true, true);
            });

            // Any playback error also goes to a clean STOP state.
            $(audioEl).on('error.empLive ended.empLive', function() {
                if (boundSessionId !== sessionId) {
                    return;
                }

                stopLiveSession(true);
            });
        }

        // Initial setup
        renderPlayButton();
        stopTimer();
        applyVolume(audio);
        bindLiveEvents(audio, sessionId);

        // Page button click
        $playBtn.on('click', function() {
            if (isStarting || isLivePlaying) {
                stopLiveSession(true);
            } else {
                startLiveSession();
            }
        });

        // Volume slider
        $volumeSlider.on('input change', function() {
            applyVolume(audio);
        });

        // Autoplay
        var autoplay = $player.data('emp-autoplay');
        if (String(autoplay) === 'true') {
            startLiveSession();
        }
    });

});