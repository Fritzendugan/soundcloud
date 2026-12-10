/* Private static reader. No account requests, storage, or network discovery. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const text = value => typeof value === 'string' ? value.trim() : '';
  const ms = value => Number.isFinite(value) && value >= 0 ? value : 0;
  const el = (tag, cls, label) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (label != null) node.textContent = label;
    return node;
  };
  const clock = value => {
    const seconds = Math.floor(ms(value) / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  };
  function instant(value) {
    // The export uses ISO timestamps. Never interpret an unzoned date in local time.
    let iso = text(value);
    if (!/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/i.test(iso)) return null;
    if (iso.length > 10 && !/(?:Z|[+-]\d\d:?\d\d)$/i.test(iso)) iso += 'Z';
    const stamp = Date.parse(iso.replace(' ', 'T'));
    return Number.isFinite(stamp) ? new Date(stamp) : null;
  }
  const utc = date => date.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  const yearOf = date => date ? String(date.getUTCFullYear()) : 'undated';

  function publicUrl(raw, kind) {
    if (typeof raw !== 'string' || !raw.startsWith('https://soundcloud.com/') || /[\s\\?#]/.test(raw)) return null;
    const path = raw.slice('https://soundcloud.com'.length);
    const allowed = kind === 'playlist' ? /^\/[\w-]+\/sets\/[\w-]+\/?$/ : /^\/[\w-]+\/[\w-]+\/?$/;
    return allowed.test(path) ? raw : null;
  }
  function archivedUrl(raw) {
    if (!text(raw) || /[\\?#\u0000-\u001f]/.test(raw) || /^\/\//.test(raw.trim())) return null;
    try {
      const u = new URL(raw, document.baseURI);
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
      if (/%(?:2f|5c|00)/i.test(u.pathname)) return null;
      const local = u.origin === location.origin;
      if (local && /^\/soundcloud-library\/audio\/\d+\.(mp3|m4a)$/.test(u.pathname)) return u.href;
      const archive = u.origin === 'https://soundcloud.mdna.in';
      return (local || archive) && /^\/(?:soundcloud\/)?media\/.+/.test(u.pathname) ? u.href : null;
    } catch { return null; }
  }
  function item(raw, key, likedAt = null) {
    const r = raw || {}, kind = ['track', 'playlist'].includes(r.kind) ? r.kind : 'unknown';
    const url = publicUrl(r.url, kind), audio = kind === 'track' ? archivedUrl(r.audio) : null;
    return {key, kind, id: r.id, title: text(r.title) || (kind === 'unknown' ? 'Unavailable entry' : `Untitled ${kind}`),
      artist: text(r.artist), url, audio, duration: ms(r.duration), created: instant(r.created_at),
      likedAt, canPlay: kind === 'track' && Boolean(audio || url)};
  }

  let likes = [], sets = [], setById = new Map(), view = [], tab = 'likes', page = 0;
  const memberships = new Map();
  const identity = r => r.kind === 'track' ? (Number.isInteger(r.id) ? `id:${r.id}` : r.url) : null;
  const audioLabel = r => new URL(r.audio).pathname.startsWith('/soundcloud-library/audio/') ? 'Cached audio' : 'Archive audio';
  let queue = [], queueName = '', cursor = -1;
  const PAGE_SIZE = 40;
  const selectedSet = () => sets[Number($('set').value)];
  const current = () => queue[cursor];
  const viewName = () => tab === 'likes' ? `Likes · ${$('year').selectedOptions[0].textContent} · ${$('order').selectedOptions[0].textContent}` : selectedSet()?.title || 'Playlists';
  const setSource = source => ({liked: 'Liked set', owned: 'Own set', 'owned + liked': 'Own + liked set'})[source] || 'Set';
  function install(doc) {
    if (!doc || !Array.isArray(doc.likes) || !Array.isArray(doc.playlists)) throw Error('shape');
    likes = doc.likes.map((r, n) => item(r?.item, `L${n}`, instant(r?.liked_at)));
    sets = doc.playlists.map((raw, n) => {
      const s = raw || {};
      return {id: s.id, title: text(s.title) || 'Untitled set', artist: text(s.artist), source: setSource(s.source),
        created: instant(s.created_at), reported: Number.isInteger(s.track_count) ? s.track_count : null,
        tracks: Array.isArray(s.tracks) ? s.tracks.map((r, i) => item(r, `S${n}:${i}`)) : []};
    });
    setById = new Map(sets.flatMap((s, i) => Number.isInteger(s.id) ? [[s.id, i]] : []));
    memberships.clear();
    sets.forEach((s, index) => s.tracks.forEach((r, slot) => {
      const key = identity(r);
      if (!key) return;
      if (!memberships.has(key)) memberships.set(key, new Map());
      const containing = memberships.get(key);
      if (!containing.has(index)) containing.set(index, slot);
    }));
    $('set').replaceChildren(...sets.map((s, i) => new Option(`${s.title} — ${[s.artist, s.source].filter(Boolean).join(' · ')}`, i)));
    $('set').disabled = !sets.length;
    const years = [...new Set(likes.map(r => yearOf(r.likedAt)))].sort();
    $('year').replaceChildren(new Option('All years', 'all'), ...years.map(y => new Option(y === 'undated' ? 'Undated' : y, y)));
    $('like-count').textContent = likes.length.toLocaleString();
    $('set-count').textContent = sets.length.toLocaleString();
    $('coverage').textContent = text(doc.coverage?.note) || 'No coverage note supplied.';
    const captured = instant(doc.captured_at);
    $('capture').textContent = captured ? `Library captured ${utc(captured)}.` : 'Capture date unavailable.';
    $('load-box').hidden = true;
    $('room').hidden = false;
    renderView();
  }
  async function loadLibrary() {
    $('retry').hidden = true;
    $('load-note').textContent = 'Opening library…';
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch('./library.json', {signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'error'});
      if (!response.ok) throw Error('http');
      install(await response.json());
    } catch {
      $('load-note').textContent = 'Could not open the library. Serve this folder over HTTP with a valid library.json beside index.html, then try again.';
      $('retry').hidden = false;
    } finally { clearTimeout(timer); }
  }
  function switchTab(next) {
    tab = next;
    $('likes-tab').setAttribute('aria-pressed', tab === 'likes');
    $('sets-tab').setAttribute('aria-pressed', tab === 'sets');
    $('like-tools').hidden = tab !== 'likes';
    $('set-tools').hidden = tab !== 'sets';
    renderView();
  }
  function renderView() {
    page = 0;
    if (tab === 'likes') {
      const y = $('year').value, term = $('query').value.trim().toLowerCase();
      const sign = $('order').value === 'oldest' ? 1 : -1;
      view = likes.filter(r => (y === 'all' || yearOf(r.likedAt) === y) && `${r.title} ${r.artist}`.toLowerCase().includes(term))
        .sort((a,b) => !a.likedAt || !b.likedAt ? Number(!a.likedAt) - Number(!b.likedAt) : sign * (a.likedAt - b.likedAt));
      $('list-super').textContent = 'Like history';
      $('list-title').textContent = $('year').selectedOptions[0].textContent;
      $('list-note').textContent = 'Sorted by time liked (UTC), not upload date. Undated likes stay at the end.';
      $('clear').hidden = view.length > 0 || (!term && y === 'all');
    } else {
      const s = selectedSet(); view = s?.tracks || [];
      $('list-super').textContent = s?.source || 'Playlist archive';
      $('list-title').textContent = s?.title || 'No playlists in this capture';
      $('list-note').textContent = s ? [s.artist, s.created && `Set created ${utc(s.created)}`, 'Original slot order; dates are not dates added.',
        s.reported !== null && s.reported !== view.length && `${view.length} slots supplied of ${s.reported} reported.`].filter(Boolean).join(' · ') : '';
      $('clear').hidden = true;
    }
    $('play-view').disabled = !view.some(r => r.canPlay);
    if (!current()) $('toggle').disabled = $('play-view').disabled;
    renderPage();
  }
  function renderPage() {
    const start = page * PAGE_SIZE, end = Math.min(start + PAGE_SIZE, view.length), nodes = [];
    for (let i = start; i < end; i++) {
      const r = view[i], row = el('li', 'entry'); row.dataset.key = r.key;
      const info = el('div', 'entry-info');
      info.append(el('div', 'entry-title', r.title));
      const openSet = r.kind === 'playlist' && setById.has(r.id);
      const medium = r.kind === 'playlist' ? (openSet ? 'Playlist' : 'Set not captured') : r.audio ? audioLabel(r) : r.canPlay ? 'SoundCloud' : 'Unavailable';
      info.append(el('div', 'entry-sub', [r.artist, medium, r.duration ? clock(r.duration) : null].filter(Boolean).join(' · ')));
      const liked = tab === 'likes', date = liked ? r.likedAt : r.created;
      const when = el(date ? 'time' : 'span', 'entry-date', date ? `${liked ? 'Liked' : 'Uploaded'} ${utc(date)}` : (liked ? 'Like date unknown' : 'Upload date unknown'));
      if (date) when.dateTime = date.toISOString();
      info.append(when);
      const containing = liked && memberships.get(identity(r));
      if (containing?.size) {
        const links = el('details', 'set-links');
        links.append(el('summary', '', `In ${containing.size} ${containing.size === 1 ? 'set' : 'sets'}`));
        for (const [index, slot] of containing) {
          const jump = el('button', '', `${sets[index].title} · slot ${slot + 1}`);
          jump.addEventListener('click', () => {
            $('set').value = index; switchTab('sets');
            page = Math.floor(slot / PAGE_SIZE); renderPage();
            const dest = $('rows').children[slot % PAGE_SIZE]; dest.tabIndex = -1; dest.focus();
          });
          links.append(jump);
        }
        info.append(links);
      }
      const action = el('button', '', openSet ? 'Open set' : r.canPlay ? 'Play' : '—');
      action.disabled = !(openSet || r.canPlay);
      action.setAttribute('aria-label', `${openSet ? 'Open set' : r.canPlay ? 'Play' : 'Unavailable'}: ${r.title}`);
      action.title = openSet ? 'Browse this set in its original order' : !r.canPlay ? 'No playable source in this capture' : r.audio ? 'Play archived audio' : 'Play using SoundCloud';
      action.addEventListener('click', () => {
        if (openSet) { $('set').value = setById.get(r.id); switchTab('sets'); $('set').focus(); }
        else startQueue(i);
      });
      row.append(el('span', 'slot', String(i + 1).padStart(2, '0')), info, action); nodes.push(row);
    }
    $('rows').start = start + 1;
    $('rows').replaceChildren(...nodes);
    $('result').textContent = view.length ? `${start + 1}–${end} of ${view.length.toLocaleString()} ${tab === 'sets' ? 'slots' : 'likes'}` : tab === 'sets' ? 'No slots supplied.' : 'No matching likes.';
    $('pages').hidden = view.length <= PAGE_SIZE;
    $('page-number').textContent = `${page + 1} / ${Math.max(1, Math.ceil(view.length / PAGE_SIZE))}`;
    $('back-page').disabled = !page; $('next-page').disabled = end >= view.length;
    markCurrent();
  }
  function markCurrent() {
    for (const node of $('rows').children) {
      if (node.dataset.key === current()?.key) node.setAttribute('aria-current', 'true');
      else node.removeAttribute('aria-current');
    }
  }

  // A queue is a snapshot of the whole filtered view (not just the visible page).
  // Never silently re-order it when browsing, wrap it, or auto-retry a broken URL.
  function nextPlayable(from, step) {
    for (let i = from + step; i >= 0 && i < queue.length; i += step) if (queue[i].canPlay) return i;
    return -1;
  }
  function startQueue(i) {
    if (i < 0 || !view[i]?.canPlay) return;
    queue = view.slice(); queueName = viewName(); start(i);
  }
  const audio = $('audio');
  let epoch = 0, state = 'Idle', usingWidget = false, widget = null, widgetReady = false, apiPromise = null;
  let clockMs = 0, lengthMs = 0, muted = false, watchdog, localEvents;
  function status(value, message) {
    state = value; $('lamp').textContent = value; $('lamp').dataset.state = value;
    $('message').textContent = message;
    $('toggle').textContent = ({Playing: 'Pause', Loading: 'Cancel', Error: 'Retry', Ended: 'Replay'})[value] || 'Play';
    $('toggle').disabled = !current();
    $('seek').disabled = !lengthMs || !['Paused','Playing','Ready'].includes(state);
  }
  function progress(position, duration) {
    clockMs = ms(position); lengthMs = ms(duration);
    $('elapsed').textContent = clock(clockMs); $('total').textContent = lengthMs ? clock(lengthMs) : '–:––';
    $('seek').value = lengthMs ? Math.min(1000, (clockMs / lengthMs) * 1000) : 0;
    $('seek').setAttribute('aria-valuetext', `${clock(clockMs)} of ${lengthMs ? clock(lengthMs) : 'unknown duration'}`);
    $('seek').disabled = !lengthMs || !['Paused','Playing','Ready'].includes(state);
  }
  function dispose() {
    ++epoch; clearTimeout(watchdog);
    localEvents?.abort(); localEvents = null;
    audio.pause();
    if (audio.hasAttribute('src')) { audio.removeAttribute('src'); audio.load(); }
    if (widget && widgetReady) {
      for (const ev of ['READY','PLAY','PAUSE','PLAY_PROGRESS','SEEK','FINISH','ERROR']) {
        if (window.SC.Widget.Events[ev]) widget.unbind(window.SC.Widget.Events[ev]);
      }
    }
    widget = null; widgetReady = false; $('embed').replaceChildren();
  }
  function fail(message) {
    dispose(); status('Error', `${message} Retry this entry${nextPlayable(cursor,1) >= 0 ? ' or choose Next' : ', or choose another entry'}.`);
  }
  function finish() {
    const next = nextPlayable(cursor, 1);
    if (next >= 0) start(next);
    else { dispose(); progress(lengthMs || clockMs, lengthMs); status('Ended', 'End of this queue.'); }
  }
  function sourceFailed(message) {
    if (!usingWidget && current()?.url) start(cursor, true);
    else fail(message);
  }
  function guardedPlay(token) {
    audio.play().catch(e => {
      if (token !== epoch || e.name === 'AbortError') return;
      clearTimeout(watchdog);
      if (e.name === 'NotAllowedError') status('Paused', 'Playback needs a gesture. Press Play to continue.');
      else sourceFailed('Archived audio could not play.');
    });
  }
  function loadLocal(r, token) {
    localEvents = new AbortController();
    const on = (type, fn) => audio.addEventListener(type, () => { if (token === epoch) fn(); }, {signal: localEvents.signal});
    const update = () => progress(audio.currentTime * 1000, ms(audio.duration * 1000) || r.duration);
    on('loadedmetadata', update); on('timeupdate', update); on('durationchange', update);
    on('playing', () => { clearTimeout(watchdog); status('Playing', 'Playing the archived audio file.'); });
    on('pause', () => { if (audio.paused && !audio.ended && state !== 'Loading') status('Paused', 'Archived audio paused.'); });
    on('ended', finish); on('error', () => sourceFailed('Archived audio is unavailable.'));
    audio.src = r.audio; guardedPlay(token);
  }
  // The API and iframe are deliberately absent until a linked track is played.
  function loadApi() {
    if (window.SC?.Widget) return Promise.resolve(window.SC.Widget);
    if (!apiPromise) apiPromise = new Promise((resolve,reject) => {
      const script = el('script');
      const failed = () => { clearTimeout(timer); script.remove(); apiPromise = null; reject(Error('Widget API unavailable')); };
      const timer = setTimeout(failed, 16000);
      script.referrerPolicy = 'no-referrer'; script.src = 'https://w.soundcloud.com/player/api.js';
      script.onerror = failed;
      script.onload = () => { clearTimeout(timer); if (window.SC?.Widget) resolve(window.SC.Widget); else failed(); };
      document.head.append(script);
    });
    return apiPromise;
  }
  async function loadWidget(r, token) {
    try {
      const Widget = await loadApi(); if (token !== epoch) return;
      const frame = el('iframe'); frame.title = 'SoundCloud player'; frame.referrerPolicy = 'no-referrer'; frame.allow = 'autoplay';
      const src = new URL('https://w.soundcloud.com/player/');
      src.search = new URLSearchParams({url:r.url, auto_play:'false', show_artwork:'false', show_comments:'false', show_user:'true', hide_related:'true', color:'eaa45f'});
      frame.src = src.href; $('embed').replaceChildren(frame);
      const w = widget = Widget(frame), E = Widget.Events;
      const live = () => token === epoch && widget === w;
      const on = (event, fn) => { if (event) w.bind(event, data => { if (live()) fn(data); }); };
      on(E.READY, () => {
        clearTimeout(watchdog); widgetReady = true; applyVolume();
        status('Ready', 'If playback does not start, press Play inside the SoundCloud player.');
        w.getDuration(d => { if (live()) progress(clockMs, ms(d) || r.duration); });
        w.play();
      });
      on(E.PLAY, () => { clearTimeout(watchdog); status('Playing', 'Playing through the official SoundCloud player.'); });
      on(E.PAUSE, () => status('Paused', 'SoundCloud playback paused.'));
      const update = data => { if (Number.isFinite(data?.currentPosition)) progress(data.currentPosition, lengthMs); };
      on(E.PLAY_PROGRESS, update); on(E.SEEK, update); on(E.FINISH, finish);
      on(E.ERROR, () => fail('SoundCloud could not play this track.'));
    } catch { if (token === epoch) fail('SoundCloud player could not load.'); }
  }
  function start(i, fallback = false) {
    if (!queue[i]?.canPlay) return;
    dispose(); cursor = i;
    const r = current(), token = epoch;
    usingWidget = fallback || !r.audio;
    $('deck-title').textContent = r.title; $('deck-artist').textContent = [r.artist, usingWidget ? 'SoundCloud' : audioLabel(r)].filter(Boolean).join(' · ');
    $('queue-note').textContent = `${queueName} · ${cursor + 1} / ${queue.length}`;
    $('prev').disabled = nextPlayable(i, -1) < 0; $('next').disabled = nextPlayable(i, 1) < 0;
    $('original').hidden = !r.url; $('original').removeAttribute('href'); if (r.url) $('original').href = r.url;
    $('deck-jump').hidden = false;
    $('deck').classList.add('active');
    markCurrent(); progress(0, r.duration);
    status('Loading', fallback ? 'Audio file unavailable. Trying the official SoundCloud player…' : usingWidget ? 'Opening the official SoundCloud player…' : 'Opening audio file…');
    watchdog = setTimeout(() => { if (token === epoch) sourceFailed('The player did not respond.'); }, 24000);
    if (usingWidget) loadWidget(r, token); else loadLocal(r, token);
  }
  function applyVolume() {
    const value = Number($('volume').value);
    audio.volume = value / 100; audio.muted = muted;
    if (widgetReady) widget.setVolume(muted ? 0 : value);
    $('mute').setAttribute('aria-pressed', muted); $('mute').textContent = muted ? 'Unmute' : 'Mute';
    $('vol-value').textContent = `${value}%`;
  }
  $('toggle').addEventListener('click', () => {
    if (!current()) { startQueue(view.findIndex(r => r.canPlay)); return; }
    if (state === 'Loading') { dispose(); status('Stopped', 'Loading cancelled. Press Play to try again.'); return; }
    if (['Stopped','Ended','Error'].includes(state)) { start(cursor); return; }
    if (!usingWidget) { if (audio.paused) guardedPlay(epoch); else audio.pause(); }
    else if (widgetReady) { if (state === 'Playing') widget.pause(); else widget.play(); }
  });
  $('seek').addEventListener('input', () => {
    if ($('seek').disabled) return;
    const position = Number($('seek').value) * lengthMs / 1000;
    if (widgetReady) widget.seekTo(position);
    else if (audio.readyState > 0) audio.currentTime = position / 1000;
    progress(position, lengthMs);
  });
  $('mute').addEventListener('click', () => { muted = !muted; applyVolume(); });
  $('volume').addEventListener('input', applyVolume);
  $('prev').addEventListener('click', () => start(nextPlayable(cursor, -1)));
  $('next').addEventListener('click', () => start(nextPlayable(cursor, 1)));
  $('play-view').addEventListener('click', () => startQueue(view.findIndex(r => r.canPlay)));
  $('retry').addEventListener('click', loadLibrary);
  $('likes-tab').addEventListener('click', () => switchTab('likes'));
  $('sets-tab').addEventListener('click', () => switchTab('sets'));
  $('query').addEventListener('input', renderView);
  for (const id of ['order','year','set']) $(id).addEventListener('change', renderView);
  $('clear').addEventListener('click', () => { $('query').value = ''; $('year').value = 'all'; renderView(); $('query').focus(); });
  function turnPage(step) { page += step; renderPage(); $('collection').focus(); }
  $('back-page').addEventListener('click', () => turnPage(-1));
  $('next-page').addEventListener('click', () => turnPage(1));
  applyVolume(); loadLibrary();
})();
