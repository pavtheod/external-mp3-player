/*
 * External MP3 Player: the bar that keeps playing between pages.
 *
 * There is no audio code here. The page where the listener pressed Play stays
 * loaded and its live player keeps playing. While the bar is open, other pages
 * of the site open in a full-size frame above that page, so each one loads
 * completely and runs its own scripts. The address, the title and the
 * Back/Forward buttons follow the frame.
 */
(function () {
    'use strict';

    var FRAME_ID = 'emp-page-frame';

    // Opened by the bar: hand this page over to the page that is playing.
    try {
        if (window.frameElement && window.frameElement.id === FRAME_ID && window.parent.empBar) {
            window.parent.empBar.bind(window);
            return;
        }
    } catch (e) { /* framed by another site: an ordinary page */ }

    if (window.empBar) {
        return;
    }

    var BAR = 64; // height in pixels
    var root = document.documentElement;
    var live = null;      // the interface of the live player (window.empLive)
    var current = null;   // the player shown in the bar
    var ui = null;
    var isOpen = false;

    var frame = null;
    var target = '';      // the page being opened
    var failed = false;
    var inerted = [];
    var baseUrl = location.href;
    var baseTitle = document.title;
    var pageId = 'base';  // history entry on screen
    var scrolls = {};     // its scroll position, for Back and Forward
    var wantedScroll = null;

    var volume = 1;
    try {
        var saved = parseFloat(localStorage.getItem('emp-volume'));
        if (saved >= 0 && saved <= 1) {
            volume = saved;
        }
    } catch (e) {}

    /* ---------- live player ---------- */

    function connect() {
        if (live || !window.empLive) {
            return;
        }
        live = window.empLive;
        live.onChange = changed;
    }

    function changed(player) {
        var state = player.state();

        if (state !== 'stopped' && current !== player) {
            current = player;
            player.setVolume(activeVolume());
        }
        if (state === 'connecting') {
            pauseArchives(frameDocument());
        }
        // Autoplay that the browser blocks must not leave an open bar behind
        var tapped = !navigator.userActivation || navigator.userActivation.isActive;
        if (!isOpen && (state === 'playing' || (state === 'connecting' && tapped))) {
            show();
        }
        render();
    }

    // Phones have no volume control in the bar: always full volume there
    function activeVolume() {
        return window.matchMedia('(max-width:700px)').matches ? 1 : volume;
    }

    function isActive(player) {
        return !!player && player.state() !== 'stopped';
    }

    function toggle(player) {
        if (isActive(player)) {
            player.stop();
        } else if (player) {
            player.start();
        }
    }

    function stopLive() {
        if (isActive(current)) {
            current.release();
        }
    }

    function pauseArchives(doc) {
        if (!doc) {
            return;
        }
        [].forEach.call(doc.querySelectorAll('audio.external-mp3-player'), function (el) {
            el.pause();
        });
    }

    function streamKey(url) {
        try {
            var u = new URL(url, baseUrl);
            return u.host + u.pathname + u.search;
        } catch (e) {
            return String(url);
        }
    }

    function findPlayer(url) {
        return live && live.players.filter(function (p) {
            return streamKey(p.url) === streamKey(url);
        })[0] || null;
    }

    // One entry per stream, even if a page shows the same stream twice
    function streams() {
        var seen = {};
        return live.players.filter(function (p) {
            var k = streamKey(p.url);
            if (seen[k] && p !== current) {
                return false;
            }
            seen[k] = true;
            return true;
        }).filter(function (p) {
            return p === current || !current || streamKey(p.url) !== streamKey(current.url);
        });
    }

    /* ---------- the bar (a shadow root keeps the theme's styles out) ---------- */

    var ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
    var ICON_STOP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';

    function build() {
        var host = document.createElement('div');
        host.id = 'emp-bar';
        var shadow = host.attachShadow({ mode: 'open' });
        // Fixed text only. Stream names are written with textContent below.
        shadow.innerHTML =
            '<style>' +
            ':host{all:initial;position:fixed;left:0;right:0;bottom:0;z-index:2147483001}:host([hidden]){display:none}' +
            '*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}[hidden]{display:none!important}' +
            '.bar{--c:var(--emp-accent,#7b2532);position:relative;display:flex;align-items:center;gap:14px;height:' + BAR + 'px;padding:0 16px;background:#fff;color:var(--c);border-top:1px solid #ddd;box-shadow:0 -4px 18px rgba(0,0,0,.1)}' +
            'button{border:0;background:none;color:inherit;cursor:pointer;padding:0;display:grid;place-items:center;flex:none}' +
            '.pp{width:44px;height:44px;border-radius:50%;background:var(--c);color:#fff}' +
            '.x{width:40px;height:44px;opacity:.75}.x:hover{opacity:1}' +
            'svg{width:20px;height:20px;fill:currentColor;display:block}' +
            '.t{flex:1;min-width:0}.n,.s{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
            '.n{font-size:15px;font-weight:600}.s{font-size:12.5px;color:#555;margin-top:2px}' +
            '.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:#aaa;margin-inline-end:6px}' +
            '.playing .dot{background:#c62828}.connecting .dot,.reconnecting .dot{background:#d99a1c;animation:b 1s infinite alternate}@keyframes b{to{opacity:.25}}' +
            '.tm{margin-inline-start:8px}' +
            'select{height:40px;max-width:190px;padding:0 8px;font-size:16px;color:var(--c);background:#fff;border:1px solid #ccc;border-radius:8px;cursor:pointer}' +
            'input{width:100px;accent-color:var(--c);cursor:pointer}' +
            ':focus-visible{outline:3px solid #1a73e8;outline-offset:2px}' +
            '.load{position:absolute;top:-1px;left:0;height:3px;width:0;background:var(--c)}.loading .load{width:85%;transition:width 6s cubic-bezier(.1,.7,.2,1)}' +
            '.err{position:fixed;left:0;right:0;top:0;bottom:' + BAR + 'px;background:#f6f6f6;color:#333;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font-size:17px}' +
            '.err p{margin:0}.err button,.err a{min-height:44px;padding:10px 20px;border-radius:8px;font-size:16px}.err button{background:var(--emp-accent,#7b2532);color:#fff}.err a{color:#333}' +
            '@media(max-width:700px){input{display:none}.bar{gap:10px;padding:0 10px}select{max-width:118px}}' +
            '@media(prefers-reduced-motion:reduce){.dot{animation:none!important}.load{transition:none!important}}' +
            '</style>' +
            '<div class="err" role="alert" hidden><p>This page could not be opened. The player is still on.</p><button type="button">Try again</button><a target="_blank" rel="noopener">Open in a new tab</a></div>' +
            '<div class="bar" role="region" aria-label="Live player"><div class="load"></div>' +
            '<button class="pp" type="button"></button>' +
            '<div class="t"><div class="n" dir="auto"></div><div class="s"><span class="dot"></span><span class="st" role="status"></span><span class="tm"></span></div></div>' +
            '<select aria-label="Choose a stream"></select>' +
            '<input type="range" min="0" max="1" step="0.05" aria-label="Volume">' +
            '<button class="x" type="button" aria-label="Close player"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4z"/></svg></button></div>';

        var q = function (s) { return shadow.querySelector(s); };
        ui = {
            host: host, bar: q('.bar'), play: q('.pp'), name: q('.n'), state: q('.st'), time: q('.tm'),
            select: q('select'), volume: q('input'), close: q('.x'),
            error: q('.err'), retry: q('.err button'), external: q('.err a'), listed: []
        };
        ui.volume.value = volume;

        ui.play.addEventListener('click', function () { toggle(current); });
        ui.close.addEventListener('click', hide);
        ui.retry.addEventListener('click', function () { load(target); });
        ui.select.addEventListener('change', function () {
            var player = ui.listed[ui.select.selectedIndex];
            if (player && player !== current) {
                player.start();
            }
        });
        ui.volume.addEventListener('input', function () {
            volume = parseFloat(ui.volume.value);
            if (current) {
                current.setVolume(volume);
            }
            try { localStorage.setItem('emp-volume', volume); } catch (e) {}
        });

        // Things that themes and reCAPTCHA keep at the bottom go above the bar
        var css = document.createElement('style');
        css.textContent =
            'html.emp-bar-open body{padding-bottom:' + BAR + 'px!important}' +
            'html.emp-bar-open .grecaptcha-badge{bottom:' + (BAR + 14) + 'px!important}' +
            'html.emp-bar-open .fusion-privacy-bar{bottom:' + BAR + 'px!important}' +
            'html.emp-bar-open #toTop,html.emp-bar-open .to-top-container{margin-bottom:' + BAR + 'px}' +
            'html.emp-framed,html.emp-framed body{overflow:hidden!important}' +
            '#' + FRAME_ID + '{position:fixed;top:0;left:0;width:100%;max-width:none;height:100vh;height:100dvh;border:0;margin:0;background:#fff;z-index:2147483000}' +
            'html.emp-bar-open #' + FRAME_ID + '{height:calc(100vh - ' + BAR + 'px);height:calc(100dvh - ' + BAR + 'px)}';
        document.head.appendChild(css);
        document.body.appendChild(host);
    }

    function show() {
        if (!ui) {
            build();
        }
        isOpen = true;
        ui.host.hidden = false;
        root.classList.add('emp-bar-open');
    }

    function hide() {
        stopLive();
        if (current && !isActive(current)) {
            current.release(); // also when it was already stopped
        }
        if (failed) {
            location.assign(target);
            return;
        }
        isOpen = false;
        ui.host.hidden = true;
        root.classList.remove('emp-bar-open');
    }

    function clock(seconds) {
        var m = Math.floor(seconds / 60);
        var s = seconds % 60;
        return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    }

    function setText(el, text) {
        if (el.textContent !== text) {
            el.textContent = text;
        }
    }

    var LABELS = { playing: 'LIVE', connecting: 'Connecting\u2026', reconnecting: 'Reconnecting\u2026', stopped: 'Stopped' };

    function render() {
        if (ui && current) {
            var state = current.state();
            var on = state !== 'stopped';
            var list = streams();

            if (list.length !== ui.listed.length || list.some(function (p, i) { return p !== ui.listed[i]; })) {
                ui.select.textContent = '';
                list.forEach(function (p) {
                    var option = document.createElement('option');
                    option.textContent = p.label || p.title || 'Live';
                    ui.select.appendChild(option);
                });
                ui.listed = list;
            }
            ui.select.selectedIndex = list.indexOf(current);
            ui.select.hidden = list.length < 2;

            setText(ui.name, current.title || current.label || baseTitle);
            setText(ui.state, LABELS[state]);
            setText(ui.time, state === 'playing' ? clock(current.elapsed()) : '');
            ui.bar.classList.remove('playing', 'connecting', 'reconnecting', 'stopped');
            ui.bar.classList.add(state);

            var action = on ? 'Stop' : 'Play';
            if (ui.play.getAttribute('aria-label') !== action) {
                ui.play.setAttribute('aria-label', action);
                ui.play.innerHTML = on ? ICON_STOP : ICON_PLAY;
            }
        }
        paint(frameDocument());
    }

    // The live buttons of a page in the frame show the state of the player below
    function paint(doc) {
        if (!doc) {
            return;
        }
        [].forEach.call(doc.querySelectorAll('.emp-live-stream-player'), function (box) {
            var on = isActive(current) && streamKey(streamOf(box)) === streamKey(current.url);
            var state = on ? current.state() : 'stopped';
            var icon = box.querySelector('.play-pause-btn .icon');
            var timer = box.querySelector('.live-timer');

            if (icon) {
                setText(icon, state === 'playing' || state === 'reconnecting' ? '\u275a\u275a' : '\u25ba');
            }
            if (timer) {
                setText(timer, state === 'playing' ? clock(current.elapsed()) : state === 'reconnecting' ? LABELS.reconnecting : 'LIVE');
            }
        });
    }

    function streamOf(box) {
        var audio = box.querySelector('audio.emp-live-audio');
        return audio && audio.getAttribute('src') || '';
    }

    /* ---------- which links stay inside ---------- */

    function sameSite(url) {
        var bare = function (host) { return host.replace(/^www\./, ''); };
        return /^https?:$/.test(url.protocol) && bare(url.host) === bare(location.host);
    }

    function isPage(url) {
        if (!sameSite(url)) {
            return false;
        }
        if (/\/(wp-admin|wp-login\.php|wp-json|wp-content|wp-includes|xmlrpc\.php)(\/|$)/.test(url.pathname) || /\/feed\/?$/.test(url.pathname)) {
            return false;
        }
        if (/\.(?!html?$|php$)[a-z0-9]{2,5}$/i.test(url.pathname)) {
            return false; // a file, for example .pdf or .mp3
        }
        return !/[?&](fb-edit|builder|customize_changeset_uuid)(=|&|$)/.test(url.search);
    }

    // An old http:// or www. link to this site is still this site
    function here(url) {
        var u = new URL(url.href);
        u.protocol = location.protocol;
        u.host = location.host;
        return u.href;
    }

    function noHash(url) {
        return String(url).split('#')[0];
    }

    /* ---------- listening to a page ---------- */

    function bind(win) {
        if (win.empBarBound) {
            return;
        }
        win.empBarBound = true;
        var framed = win !== window;

        // Live buttons in the frame control the player below. First in line,
        // before anything else in that page can react.
        if (framed) {
            win.addEventListener('click', function (e) {
                var button = e.target.closest && e.target.closest('.emp-live-stream-player .play-pause-btn');
                if (!button) {
                    return;
                }
                e.preventDefault();
                e.stopImmediatePropagation();

                var box = button.closest('.emp-live-stream-player');
                var url = streamOf(box);
                if (!live || !/^https?:/.test(new URL(url || 'x:', win.location.href).protocol)) {
                    return;
                }
                var player = isActive(current) && streamKey(current.url) === streamKey(url) ? current : findPlayer(url);
                if (!player) {
                    player = live.add(
                        new URL(url, win.location.href).href,
                        box.getAttribute('data-emp-title') || '',
                        box.getAttribute('data-emp-label') || ''
                    );
                }
                toggle(player);
            }, true);
        }

        // Last in line: menus, tabs and galleries handle their own clicks first
        win.addEventListener('click', function (e) {
            if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
                return;
            }
            var a = e.target.closest && e.target.closest('a[href]');
            if (!a || a.hasAttribute('download') || (a.target && !/^_(self|top|parent)$/i.test(a.target))) {
                return;
            }
            var raw = a.getAttribute('href');
            if (!raw || raw.charAt(0) === '#') {
                return;
            }
            var url;
            try {
                url = new URL(raw, win.document.baseURI);
            } catch (err) {
                return;
            }
            if (!/^https?:$/.test(url.protocol)) {
                return;
            }
            if (url.hash && noHash(url.href) === noHash(win.location.href)) {
                return; // a place on the same page
            }
            if (isOpen) {
                e.preventDefault();
                if (isPage(url)) {
                    go(here(url));
                } else {
                    window.open(url.href, '_blank', 'noopener');
                }
            } else if (framed) {
                e.preventDefault(); // the bar is closed: leave the frame
                location.assign(url.href);
            }
        });

        // Search boxes, comments and other forms that load a new page
        win.addEventListener('submit', function (e) {
            var form = e.target;
            if (!isOpen || e.defaultPrevented || !form.getAttribute) {
                return;
            }
            var button = e.submitter;
            var aim = button && button.getAttribute('formtarget') || form.getAttribute('target') || '';
            if (aim && !/^_(self|top|parent)$/i.test(aim)) {
                return;
            }
            var url, method;
            try {
                url = new URL(button && button.getAttribute('formaction') || form.getAttribute('action') || win.location.href, win.document.baseURI);
            } catch (err) {
                return;
            }
            method = (button && button.getAttribute('formmethod') || form.getAttribute('method') || 'get').toLowerCase();
            if (method === 'dialog') {
                return;
            }

            if (sameSite(url) && method === 'get') {
                e.preventDefault();
                var data = new win.FormData(form);
                if (button && button.name) {
                    data.append(button.name, button.value);
                }
                url.search = new URLSearchParams(data).toString();
                url.hash = '';
                go(here(url));
                return;
            }
            if (sameSite(url) && framed) {
                return; // posts inside the frame already
            }

            // Send the result to the frame, or to a new tab for another site
            var old = form.getAttribute('target');
            if (sameSite(url)) {
                remember();
                openFrame();
                target = here(url);
                setLoading(true);
                form.setAttribute('target', FRAME_ID);
                push(target);
            } else {
                form.setAttribute('target', '_blank');
            }
            setTimeout(function () {
                if (old === null) {
                    form.removeAttribute('target');
                } else {
                    form.setAttribute('target', old);
                }
            }, 0);
        });

        if (framed) {
            if (win.document.readyState === 'loading') {
                win.document.addEventListener('DOMContentLoaded', function () { paint(win.document); });
            } else {
                paint(win.document);
            }
        }
    }

    /* ---------- pages in the frame ---------- */

    function frameDocument() {
        try {
            return frame && frame.contentDocument;
        } catch (e) {
            return null;
        }
    }

    function view() {
        return frame ? frame.contentWindow : window;
    }

    function remember() {
        try {
            scrolls[pageId] = view().scrollY;
        } catch (e) {}
    }

    function push(url) {
        pageId = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
        history.pushState({ empPage: pageId }, '', url);
    }

    function go(url) {
        remember();
        wantedScroll = null;

        if (noHash(url) === noHash(baseUrl)) {
            // The page that is playing is still loaded: show it again
            if (frame) {
                push(url);
                closeFrame();
            }
            var place = null;
            try {
                place = document.getElementById(decodeURIComponent(new URL(url).hash.slice(1)));
            } catch (e) {}
            if (place) {
                place.scrollIntoView();
            } else {
                window.scrollTo(0, 0);
            }
            return;
        }

        if (url !== location.href) {
            push(url);
        }
        load(url);
    }

    function setLoading(on) {
        ui.bar.classList.remove('loading');
        if (on) {
            void ui.bar.offsetWidth; // restart the animation
            ui.bar.classList.add('loading');
        }
    }

    function setFailed(on) {
        failed = on;
        ui.error.hidden = !on;
        if (on) {
            ui.external.href = target;
        }
    }

    function openFrame() {
        if (frame) {
            return;
        }
        // Leaving this page would also have ended its MP3 playlists
        pauseArchives(document);

        frame = document.createElement('iframe');
        frame.id = FRAME_ID;
        frame.name = FRAME_ID;
        frame.title = baseTitle;
        frame.allow = 'fullscreen; autoplay; clipboard-write; web-share';
        frame.addEventListener('load', loaded);
        [].forEach.call(document.body.children, function (el) {
            if (el !== ui.host && !el.inert) {
                el.inert = true;
                inerted.push(el);
            }
        });
        document.body.appendChild(frame);
        root.classList.add('emp-framed');
    }

    function load(url) {
        target = url;
        setFailed(false);
        setLoading(true);
        openFrame();

        // Only the place on the page changes: there will be no load event
        var inPage = false;
        try {
            inPage = url.indexOf('#') > -1 && noHash(frame.contentWindow.location.href) === noHash(url);
        } catch (e) {}

        // replace() keeps one history entry per page
        frame.contentWindow.location.replace(url);
        if (inPage) {
            setLoading(false);
        }
    }

    function loaded() {
        if (!frame || !target) {
            return;
        }
        var win = frame.contentWindow;
        var href = '';
        try {
            href = win.location.href;
        } catch (e) {} // no signal, or the page moved to another site

        if (href === 'about:blank') {
            return;
        }
        setLoading(false);
        if (!href) {
            setFailed(true);
            return;
        }

        setFailed(false);
        bind(win);
        if (noHash(href) !== noHash(location.href)) {
            history.replaceState({ empPage: pageId }, '', href); // after a redirect or a form
        }
        target = href;
        document.title = win.document.title;
        frame.title = win.document.title;
        if (wantedScroll) {
            win.scrollTo({ top: wantedScroll, behavior: 'instant' });
            // On Back, some browsers load the page twice: keep it a moment
            var used = wantedScroll;
            setTimeout(function () {
                if (wantedScroll === used) {
                    wantedScroll = null;
                }
            }, 3000);
        }
        paint(win.document);
    }

    function closeFrame() {
        if (!frame) {
            return;
        }
        frame.remove();
        frame = null;
        target = '';
        setLoading(false);
        setFailed(false);
        inerted.forEach(function (el) { el.inert = false; });
        inerted = [];
        root.classList.remove('emp-framed');
        document.title = baseTitle;
    }

    window.addEventListener('popstate', function (e) {
        var isBase = noHash(location.href) === noHash(baseUrl);
        if (isBase && !frame) {
            return; // an ordinary # link on this page
        }
        // Ours to handle: some themes would reload the page here
        e.stopImmediatePropagation();
        remember();
        pageId = e.state && e.state.empPage || 'base';

        if (isBase) {
            closeFrame();
            window.scrollTo(0, scrolls[pageId] || 0);
        } else if (isOpen) {
            wantedScroll = scrolls[pageId] || null;
            load(location.href);
        } else {
            location.reload();
        }
    }, true);

    // The signal is back: open the page that failed
    window.addEventListener('online', function () {
        if (failed && target) {
            load(target);
        }
    });

    window.empBar = { bind: bind, connect: connect, stopLive: stopLive };
    connect();
    bind(window);
})();
