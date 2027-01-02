jQuery(document).ready(function($) {

    // VERSION: 4.2.0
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
    // 7. (4.1.0) Lost signal: wait for a short silence, then reconnect to the
    //    live point by itself. Only the listener's Stop ends the session.
    // 8. (4.2.0) Optional bar that keeps playing between pages. The bar has no
    //    audio of its own: it only uses the window.empLive interface below.

    var empPlayerIdCounter = 0;
    var empMediaSessionOwnerId = null;
    var empSilentAudio = null;
    var empSilentUrl = null;
    var empSilentActive = false; // true only while a lost signal is being restored

    var empConfig = window.empSettings || {};

    // Total silence allowed before jumping back to the live point (seconds)
    var EMP_MAX_SILENCE = Number(empConfig.maxSilence) > 0 ? Number(empConfig.maxSilence) : 15;
    // How long to keep trying when there is no signal (minutes)
    var EMP_RETRY_MS = (Number(empConfig.retryMinutes) > 0 ? Number(empConfig.retryMinutes) : 5) * 60000;
    // Pauses between attempts, and how long one attempt may take
    var EMP_RETRY_DELAYS = [0, 2000, 4000, 8000, 10000];
    var EMP_ATTEMPT_MS = 15000;
    // A connection counts as good again after playing this long
    var EMP_STABLE_MS = 10000;

    // This page was opened by the bar, above the page that is playing. Its
    // live buttons then control that page, and no second live player starts.
    var empBarAbove = null;
    try {
        if (window.frameElement && window.frameElement.id === 'emp-page-frame') {
            empBarAbove = window.parent.empBar || null;
        }
    } catch (e) {}

    // Interface for the bar. It exists only where the option is on.
    var empLive = null;
    if (empConfig.keepPlaying && !empBarAbove) {
        empLive = {
            players: [],
            onChange: null, // the bar sets this
            add: addLivePlayer
        };
    }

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
        empSilentActive = false;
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
        empSilentActive = false;
        if (empSilentAudio) {
            empSilentAudio.pause();
            finish();
            return;
        }

        try {
            var silent = new Audio(getSilentUrl());
            empSilentAudio = silent;

            silent.addEventListener('playing', function() {
                if (!empSilentActive) {
                    silent.pause();
                }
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
     * While reconnecting, play the silent sound so the phone does not put the
     * page to sleep behind a locked screen. It ends as soon as the stream is
     * back, or when we stop trying.
     * onSystemPause: a call or another app took the sound meanwhile.
     */
    function playSilentWhileReconnecting(onSystemPause) {
        dropSilentAudio();

        try {
            var silent = new Audio(getSilentUrl());
            silent.loop = true;
            empSilentAudio = silent;
            empSilentActive = true;

            silent.addEventListener('pause', function() {
                if (empSilentActive && empSilentAudio === silent) {
                    empSilentActive = false;
                    onSystemPause();
                }
            });

            var silentPromise = silent.play();
            if (silentPromise && typeof silentPromise.catch === 'function') {
                silentPromise.catch(function() {});
            }
        } catch (e) {}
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

        // 3. The live player of the page below, when the bar opened this one
        if (empBarAbove) {
            empBarAbove.stopLive();
        }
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
    function initLivePlayer(element) {
        var $player       = $(element);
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

        // Lost-signal handling
        var isReconnecting = false;
        var lostSince = 0;        // when the current loss began
        var retryCount = 0;
        var retryTimer = null;
        var attemptTimer = null;
        var monitorTimer = null;
        var playingSince = 0;
        var silenceMs = 0;        // total silence since the last connection
        var stallMs = 0;          // the present silence only
        var lastWallTime = 0;
        var lastAudioTime = 0;
        var mediaShowsLost = false; // lock screen currently says "Reconnecting"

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

        // Tell the bar, if there is one, that something changed
        function notifyBar() {
            if (empLive && empLive.onChange) {
                empLive.onChange(barPlayer);
            }
        }

        // What the bar may see and do. All the work stays in this file.
        var barPlayer = {
            url: streamUrl,
            title: $player.attr('data-emp-title') || '',
            label: $player.attr('data-emp-label') || '',
            start: function() {
                startLiveSession();
            },
            stop: function() {
                stopLiveSession(true);
            },
            // Stop, and also give back the phone's media controls
            release: function() {
                stopLiveSession(false);
            },
            state: function() {
                if (isSignalLost()) {
                    return 'reconnecting';
                }
                return isLivePlaying ? 'playing' : (isStarting ? 'connecting' : 'stopped');
            },
            elapsed: function() {
                return elapsedSeconds;
            },
            setVolume: function(value) {
                $volumeSlider.val(value);
                applyVolume(audio);
            }
        };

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

        function isSignalLost() {
            return isReconnecting || stallMs >= 3000;
        }

        function showTime() {
            // Keep the lock screen in step with the page
            if (mediaShowsLost !== isSignalLost() && empMediaSessionOwnerId === playerId) {
                updateMediaInfo();
            }
            notifyBar();
            if (isSignalLost()) {
                $timerDisplay.text('Reconnecting\u2026');
                return;
            }
            var minutes = Math.floor(elapsedSeconds / 60);
            var seconds = elapsedSeconds % 60;
            var mm = minutes < 10 ? '0' + minutes : String(minutes);
            var ss = seconds < 10 ? '0' + seconds : String(seconds);
            $timerDisplay.text(mm + ':' + ss);
        }

        function startTimer() {
            if (timerInterval) {
                clearInterval(timerInterval);
            }

            resetTimer();

            timerInterval = setInterval(function() {
                elapsedSeconds++;
                showTime();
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

        /**
         * Title on the lock screen. The second line says "Reconnecting"
         * while the signal is lost.
         */
        function updateMediaInfo() {
            mediaShowsLost = isSignalLost();
            try {
                if (typeof MediaMetadata !== 'undefined') {
                    navigator.mediaSession.metadata = new MediaMetadata({
                        title: mediaTitle,
                        artist: mediaShowsLost ? 'Reconnecting\u2026' : mediaArtist,
                        album: mediaAlbum
                    });
                }
            } catch (e) {}
        }

        function setupMediaSession() {
            if (!('mediaSession' in navigator)) {
                return;
            }

            empMediaSessionOwnerId = playerId;

            updateMediaInfo();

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
            cancelReconnect();
            stopMonitor();
            isStarting = false;
            isLivePlaying = false;

            renderPlayButton();
            stopTimer();

            // Replace with an empty shell so the next Play is always
            // a fresh live session.
            replaceAudioElement(false, keepControls);
            notifyBar();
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
         * Watch for silence while the stream should be playing.
         * Real time that passes without the sound advancing is silence. This
         * also works after the phone has put the page to sleep for a while.
         */
        function startMonitor() {
            stopMonitor();
            playingSince = Date.now();
            silenceMs = 0;
            lastWallTime = playingSince;
            lastAudioTime = audio.currentTime;
            monitorTimer = setInterval(checkSilence, 1000);
        }

        function stopMonitor() {
            if (monitorTimer) {
                clearInterval(monitorTimer);
                monitorTimer = null;
            }
            stallMs = 0;
        }

        function checkSilence() {
            var now = Date.now();
            var audioTime = audio.currentTime;
            var missing = (now - lastWallTime) - (audioTime - lastAudioTime) * 1000;

            lastWallTime = now;
            lastAudioTime = audioTime;
            silenceMs = Math.max(0, silenceMs + missing);

            if (missing < 500) {
                stallMs = 0;
                if (now - playingSince >= EMP_STABLE_MS) {
                    retryCount = 0;
                    lostSince = 0;
                }
                return;
            }

            stallMs += missing;
            if (silenceMs > EMP_MAX_SILENCE * 1000) {
                beginReconnect(now - stallMs);
            }
        }

        /**
         * The signal is lost: close the old connection and open new ones
         * until the stream is back, the time is up, or the listener stops.
         */
        function beginReconnect(since) {
            if (isReconnecting) {
                return;
            }

            stopMonitor();
            isReconnecting = true;
            isLivePlaying = false;
            isStarting = true; // the page button means Stop meanwhile
            // An unstable connection does not get a new time limit each time
            lostSince = lostSince || since;

            showTime();
            playSilentWhileReconnecting(function() {
                if (isReconnecting) {
                    stopLiveSession(true, true);
                }
            });
            scheduleAttempt();
        }

        function clearReconnectTimers() {
            clearTimeout(retryTimer);
            clearTimeout(attemptTimer);
            retryTimer = null;
            attemptTimer = null;
        }

        function cancelReconnect() {
            clearReconnectTimers();
            isReconnecting = false;
            retryCount = 0;
            lostSince = 0;
        }

        function scheduleAttempt() {
            clearReconnectTimers();

            var left = lostSince + EMP_RETRY_MS - Date.now();
            if (left <= 0) {
                stopLiveSession(true);
                return;
            }

            var delay = EMP_RETRY_DELAYS[Math.min(retryCount, EMP_RETRY_DELAYS.length - 1)];
            if (delay > 0) {
                // Spread the listeners out after a server restart
                delay += Math.random() * 1000;
            }
            retryCount++;
            retryTimer = setTimeout(attemptReconnect, Math.min(delay, left));
        }

        function attemptReconnect() {
            clearReconnectTimers();
            if (Date.now() - lostSince >= EMP_RETRY_MS) {
                stopLiveSession(true);
                return;
            }

            var liveAudio = replaceAudioElement(true);

            function failed() {
                if (isReconnecting && liveAudio === audio) {
                    attemptFailed();
                }
            }

            attemptTimer = setTimeout(failed, EMP_ATTEMPT_MS);

            var playPromise = liveAudio.play();
            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(failed);
            }
        }

        function attemptFailed() {
            replaceAudioElement(false); // closes the failed connection
            scheduleAttempt();
        }

        // The network is back: do not wait for the next scheduled attempt
        window.addEventListener('online', function() {
            if (isReconnecting) {
                attemptReconnect();
            }
        });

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
            notifyBar();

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
                var isRestored = isReconnecting;

                clearReconnectTimers();
                isReconnecting = false;
                isStarting = false;
                isLivePlaying = true;

                renderPauseButton();
                if (isNewSession) {
                    dropSilentAudio();
                    startMonitor();
                    if (isRestored) {
                        showTime(); // same listening session: keep counting
                    } else {
                        startTimer();
                    }
                }
                setMediaSessionPlayingState();
                notifyBar();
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

                // At the end of a lost stream the browser also reports "pause";
                // the "ended" event that follows takes care of it.
                if (isStopping || isStarting || audioEl.ended) {
                    return;
                }

                stopLiveSession(true, true);
            });

            // Connection lost while listening: reconnect.
            // Play that never started: clean STOP state.
            $(audioEl).on('error.empLive ended.empLive', function() {
                if (boundSessionId !== sessionId) {
                    return;
                }

                if (isReconnecting) {
                    attemptFailed();
                } else if (isLivePlaying) {
                    beginReconnect(Date.now());
                } else {
                    stopLiveSession(true);
                }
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

        if (empLive) {
            empLive.players.push(barPlayer);
        }

        // Autoplay
        var autoplay = $player.data('emp-autoplay');
        if (String(autoplay) === 'true') {
            startLiveSession();
        }
    }

    /**
     * A stream that exists only on a page opened by the bar: give it its own
     * hidden player here, so that it uses exactly the same code.
     */
    function addLivePlayer(url, title, label) {
        var $player = $('<div class="emp-live-stream-player"></div>').attr({
            'data-emp-title': title,
            'data-emp-label': label
        });

        $player.append(
            $('<audio class="emp-live-audio" preload="none"></audio>').attr('src', url),
            '<button type="button" class="play-pause-btn"></button>',
            '<input type="range" class="volume-slider" min="0" max="1" step="0.01" value="1">',
            '<span class="live-timer"></span>'
        );
        $player[0].style.setProperty('display', 'none', 'important');
        $player.appendTo(document.body);
        initLivePlayer($player[0]);

        return empLive.players[empLive.players.length - 1];
    }

    // The bar must be listening before a player with autoplay starts
    if (empLive) {
        window.empLive = empLive;
        if (window.empBar) {
            window.empBar.connect();
        }
    }

    if (empBarAbove) {
        empBarAbove.bind(window);
    } else {
        $('.emp-live-stream-player').each(function() {
            initLivePlayer(this);
        });
    }

});