(() => {
  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => [...r.querySelectorAll(s)];
  const dataEl = $('#track-data');
  const TRACKS = dataEl ? JSON.parse(dataEl.textContent) : {};
  const audio = $('#audio');
  const bar = $('#player-bar');
  if (!audio || !bar) return;

  const ROOT = document.body.dataset.root || '';
  const url = p => (p ? ROOT + p : p);
  const canvas = $('#wave');
  const PAGE_TRACK = parseInt(document.body.dataset.pageTrack || '0', 10);
  const DEFAULT_TRACK = 687458977; // FL THURSDAYS 26 sep 2019 COLLAB

  let current = null;
  let queue = [];
  let qindex = 0;
  let pendingAutoplay = false;

  const iconPlay = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  const iconPause = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';

  function fmt(s) {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  }

  function updateBar(track) {
    $('#pb-art').src = url(track.art) || '';
    $('#pb-title').textContent = track.title;
    $('#pb-artist').textContent = track.artist;
    $('#pb-title').href = url(track.href);
  }

  function play() {
    if (!audio.src) return;
    const p = audio.play();
    if (p && p.catch) {
      p.catch(() => {
        pendingAutoplay = true;
        const kick = () => { pendingAutoplay = false; audio.play().catch(() => {}); };
        document.addEventListener('pointerdown', kick, {once: true, capture: true});
        document.addEventListener('keydown', kick, {once: true, capture: true});
      });
    }
  }

  function load(track, autoplay=true, at=0) {
    if (!track || !track.src) return;
    current = track;
    audio.src = url(track.src);
    audio.currentTime = at || 0;
    updateBar(track);
    document.title = `${track.title} — ${track.artist}`;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title, artist: track.artist,
        artwork: track.art ? [{src: url(track.art), sizes: '512x512', type: 'image/jpeg'}] : []
      });
    }
    $$('.track-row').forEach(r => r.classList.toggle('playing', r.dataset.id === String(track.id)));
    if (canvas) drawWave(canvas, track.wave, 0);
    updateToggle();
    updateSeek();
    if (autoplay) play();
  }

  function updateToggle() {
    const icon = audio.paused ? iconPlay : iconPause;
    const btn = $('#pb-toggle');
    if (btn) btn.innerHTML = icon;
    const big = $('#big-play');
    if (big) big.innerHTML = icon;
  }

  function startFallback() {
    const t = TRACKS[DEFAULT_TRACK] || Object.values(TRACKS).find(x => x.src);
    if (t) load(t, true);
  }

  function toggle() {
    if (!current) { startFallback(); return; }
    if (audio.paused) play(); else audio.pause();
  }

  function seekTo(sec, playIt=true) {
    if (!current) return;
    const d = audio.duration || current.duration || 0;
    const target = Math.max(0, Math.min(sec, d || sec));
    audio.currentTime = target;
    if (playIt && audio.paused) play();
    updateSeek();
  }

  function updateSeek() {
    const d = audio.duration || (current ? current.duration : 0);
    const pct = d ? (audio.currentTime / d) * 100 : 0;
    const seek = $('#pb-seek');
    if (seek) { seek.value = pct * 10; seek.style.setProperty('--fill', pct + '%'); }
    const time = $('#pb-time');
    if (time) time.textContent = `${fmt(audio.currentTime)} / ${fmt(d)}`;
    const big = $('#big-time');
    if (big) big.textContent = `${fmt(audio.currentTime)} / ${fmt(d)}`;
    if (canvas && current) drawWave(canvas, current.wave, d ? audio.currentTime / d : 0);
    if (current) sessionStorage.setItem('scp', JSON.stringify({id: current.id, t: audio.currentTime, p: !audio.paused}));
  }

  function drawWave(cnv, samples, progress) {
    if (!samples || !samples.length) return;
    const dpr = window.devicePixelRatio || 1;
    const w = cnv.clientWidth, h = cnv.clientHeight;
    if (cnv.width !== Math.round(w * dpr) || cnv.height !== Math.round(h * dpr)) {
      cnv.width = Math.round(w * dpr); cnv.height = Math.round(h * dpr);
    }
    const ctx = cnv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const n = samples.length, bw = w / n;
    const max = Math.max(...samples, 1);
    for (let i = 0; i < n; i++) {
      const v = samples[i] / max;
      const bh = Math.max(2, v * (h - 6));
      ctx.fillStyle = (i / n) < progress ? (getComputedStyle(document.documentElement).getPropertyValue('--wave-play') || '#eaa45f') : (getComputedStyle(document.documentElement).getPropertyValue('--wave') || '#4a3d33');
      ctx.fillRect(i * bw, h - bh, Math.max(1, bw - 1), bh);
    }
  }

  function playQueue(list, start=0) {
    queue = list.filter(t => t && t.src);
    qindex = Math.max(0, start);
    if (queue.length) load(queue[qindex]);
  }

  audio.addEventListener('timeupdate', updateSeek);
  audio.addEventListener('play', updateToggle);
  audio.addEventListener('pause', updateToggle);
  audio.addEventListener('ended', () => {
    if (qindex + 1 < queue.length) { qindex++; load(queue[qindex]); }
    else updateToggle();
  });
  audio.addEventListener('loadedmetadata', updateSeek);

  // The native waveform and the video are alternate ways to hear the track.
  // Keep the iframe and description link usable even if the API is blocked.
  const frames = $$('iframe.track-video');
  if (frames.length) {
    window.onYouTubeIframeAPIReady = () => {
      const players = frames.map(frame => new YT.Player(frame, {
        host: 'https://www.youtube-nocookie.com',
        events: {
          onStateChange({data, target}) {
            if (data !== YT.PlayerState.PLAYING) return;
            audio.pause();
            pauseOthers(target);
          }
        }
      }));
      function pauseOthers(active) {
        for (const player of players) {
          if (player !== active && player.getPlayerState?.() === YT.PlayerState.PLAYING) {
            player.pauseVideo();
          }
        }
      }
      audio.addEventListener('play', () => pauseOthers());
    };
    const api = document.createElement('script');
    api.src = 'https://www.youtube.com/iframe_api';
    document.head.append(api);
  }

  const pbToggle = $('#pb-toggle');
  if (pbToggle) pbToggle.addEventListener('click', toggle);
  const bigPlay = $('#big-play');
  if (bigPlay) bigPlay.addEventListener('click', toggle);
  const artBtn = $('#pb-art-btn');
  if (artBtn) artBtn.addEventListener('click', toggle);
  const seek = $('#pb-seek');
  if (seek) seek.addEventListener('input', () => {
    if (!audio.duration) return;
    audio.currentTime = (seek.value / 1000) * audio.duration;
  });
  const vol = $('#pb-vol');
  if (vol) {
    vol.value = localStorage.getItem('scv') || 85;
    audio.volume = vol.value / 100;
    vol.addEventListener('input', () => {
      audio.volume = vol.value / 100;
      localStorage.setItem('scv', vol.value);
    });
  }

  $$('[data-play]').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault();
      const id = btn.dataset.play;
      const list = (btn.dataset.queue ? JSON.parse(btn.dataset.queue) : [id]);
      playQueue(list.map(x => TRACKS[x]).filter(Boolean), Math.max(0, list.indexOf(id)));
    });
  });
  $$('[data-queue-all]').forEach(btn => {
    btn.addEventListener('click', () => playQueue(JSON.parse(btn.dataset.queueAll).map(x => TRACKS[x]).filter(Boolean)));
  });

  // Comments on the timeline: hover a dot or a comment to see the text there,
  // click either one to seek and play.
  const tip = $('#wave-tip');
  function commentRow(cid) { return document.getElementById('c' + cid); }
  function showTip(cid) {
    if (!tip) return;
    const row = commentRow(cid);
    const marker = document.querySelector(`.marker[data-cid="${cid}"]`);
    if (!row || !marker) return;
    const author = row.querySelector('.c-author b')?.textContent?.trim() || '';
    const body = row.querySelector('.c-body')?.textContent?.trim() || '';
    const label = row.dataset.tsLabel || '';
    tip.replaceChildren();
    const head = document.createElement('div'); head.className = 't';
    head.textContent = author + (label ? ' · ' + label : '');
    const text = document.createElement('div'); text.className = 'b';
    text.textContent = body.length > 220 ? body.slice(0, 219) + '…' : body;
    tip.append(head, text);
    tip.style.left = marker.style.left;
    tip.style.display = 'block';
    marker.classList.add('hot');
    row.classList.add('hot');
  }
  function hideTip() {
    if (tip) tip.style.display = 'none';
    $$('.marker.hot').forEach(m => m.classList.remove('hot'));
    $$('.comment.hot').forEach(c => c.classList.remove('hot'));
  }
  $$('.marker').forEach(m => {
    m.addEventListener('mouseenter', () => showTip(m.dataset.cid));
    m.addEventListener('mouseleave', hideTip);
    m.addEventListener('click', e => {
      e.stopPropagation();
      seekTo(parseFloat(m.dataset.seek));
    });
  });
  $$('.comment[data-seek]').forEach(c => {
    c.addEventListener('mouseenter', () => showTip(c.dataset.cid));
    c.addEventListener('mouseleave', hideTip);
    c.addEventListener('click', e => {
      if (e.target.closest('a')) return;
      const sel = window.getSelection();
      if (sel && sel.toString().length) return;
      seekTo(parseFloat(c.dataset.seek));
    });
  });

  // Track-page waveform interaction
  if (canvas) {
    let dragging = false;
    const seekFromEvent = e => {
      if (!audio.duration) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      audio.currentTime = (x / rect.width) * audio.duration;
      if (audio.paused) play();
    };
    canvas.addEventListener('pointerdown', e => { dragging = true; canvas.setPointerCapture(e.pointerId); seekFromEvent(e); });
    canvas.addEventListener('pointermove', e => { if (dragging) seekFromEvent(e); });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('resize', () => {
      if (current) drawWave(canvas, current.wave, audio.duration ? audio.currentTime / audio.duration : 0);
    });
  }

  // Space toggles when not typing.
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !['INPUT','TEXTAREA','BUTTON','A'].includes(document.activeElement.tagName)) {
      e.preventDefault(); toggle();
    }
  });

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => seekTo(audio.currentTime - 10));
    navigator.mediaSession.setActionHandler('seekforward', () => seekTo(audio.currentTime + 10));
  }

  // Restore the last track/position across navigation; otherwise start the
  // page's own track on a track page, and the named default everywhere else.
  let restored = null;
  try { restored = JSON.parse(sessionStorage.getItem('scp') || 'null'); } catch (e) {}
  const own = PAGE_TRACK ? TRACKS[PAGE_TRACK] : null;
  if (own) {
    // A track page always shows its own track; keep the position only if the
    // last thing playing was this same track.
    if (restored && restored.id === own.id) {
      load(own, false, restored.t || 0);
      if (restored.p) play();
    } else {
      load(own, true);
    }
  } else if (restored && TRACKS[restored.id] && TRACKS[restored.id].src) {
    const t = TRACKS[restored.id];
    load(t, false, restored.t || 0);
    if (restored.p) play();
  } else {
    const t = TRACKS[DEFAULT_TRACK] || Object.values(TRACKS).find(x => x.src);
    if (t) load(t, true);
  }
})();
