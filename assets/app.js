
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

  let current = null;
  let queue = [];
  let qindex = 0;

  const iconPlay = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
  const iconPause = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';

  function fmt(s) {
    if (!isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60), sec = Math.floor(s % 60);
    return `${m}:${String(sec).padStart(2, '0')}`;
  }

  function load(track, autoplay=true, at=0) {
    if (!track || !track.src) return;
    current = track;
    audio.src = url(track.src);
    audio.currentTime = at || 0;
    bar.classList.add('show');
    $('#pb-art').src = url(track.art);
    $('#pb-title').textContent = track.title;
    $('#pb-artist').textContent = track.artist;
    $('#pb-title').href = url(track.href);
    document.title = `${track.title} — ${track.artist}`;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title, artist: track.artist,
        artwork: track.art ? [{src: url(track.art), sizes: '512x512', type: 'image/jpeg'}] : []
      });
    }
    $$('.track-row').forEach(r => r.classList.toggle('playing', r.dataset.id === String(track.id)));
    if (canvas) drawWave(canvas, track.wave, 0);
    if (autoplay) audio.play().catch(() => {});
    updateToggle();
  }

  function updateToggle() {
    const btn = $('#pb-toggle');
    if (btn) btn.innerHTML = audio.paused ? iconPlay : iconPause;
    const big = $('#big-play');
    if (big) big.innerHTML = audio.paused ? iconPlay : iconPause;
  }

  function toggle() {
    if (!current) {
      const first = Object.values(TRACKS).find(t => t.src);
      if (first) load(first);
      return;
    }
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  function seekTo(sec) {
    if (!current) return;
    audio.currentTime = Math.max(0, Math.min(sec, audio.duration || sec));
  }

  function updateSeek() {
    const pct = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    const seek = $('#pb-seek');
    if (seek) { seek.value = pct * 10; seek.style.setProperty('--fill', pct + '%'); }
    const time = $('#pb-time');
    if (time) time.textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration || (current ? current.duration : 0))}`;
    const big = $('#big-time');
    if (big) big.textContent = `${fmt(audio.currentTime)} / ${fmt(audio.duration || (current ? current.duration : 0))}`;
    const canv = $('#wave');
    if (canv && current) drawWave(canv, current.wave, audio.duration ? audio.currentTime / audio.duration : 0);
    if (current) sessionStorage.setItem('scp', JSON.stringify({id: current.id, t: audio.currentTime, p: !audio.paused}));
  }

  function drawWave(canvas, samples, progress) {
    if (!samples || !samples.length) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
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
  const close = $('#pb-close');
  if (close) close.addEventListener('click', () => { audio.pause(); bar.classList.remove('show'); });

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
  $$('[data-seek]').forEach(el => {
    el.addEventListener('click', e => { e.preventDefault(); seekTo(parseFloat(el.dataset.seek)); });
  });

  // Track-page waveform interaction
  const canvas = $('#wave');
  if (canvas) {
    let dragging = false;
    const seekFromEvent = e => {
      if (!audio.duration) return;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
      audio.currentTime = (x / rect.width) * audio.duration;
    };
    canvas.addEventListener('pointerdown', e => { dragging = true; canvas.setPointerCapture(e.pointerId); seekFromEvent(e); });
    canvas.addEventListener('pointermove', e => { if (dragging) seekFromEvent(e); });
    canvas.addEventListener('pointerup', () => { dragging = false; });
    window.addEventListener('resize', () => {
      if (current) drawWave(canvas, current.wave, audio.duration ? audio.currentTime / audio.duration : 0);
    });
    if (current) drawWave(canvas, current.wave, 0);
  }

  // Space toggles when not typing.
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !['INPUT','TEXTAREA','BUTTON','A'].includes(document.activeElement.tagName)) {
      e.preventDefault(); toggle();
    }
  });

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => audio.play());
    navigator.mediaSession.setActionHandler('pause', () => audio.pause());
    navigator.mediaSession.setActionHandler('seekbackward', () => seekTo(audio.currentTime - 10));
    navigator.mediaSession.setActionHandler('seekforward', () => seekTo(audio.currentTime + 10));
  }

  // Restore position after page navigation (paused, so no autoplay surprise).
  try {
    const saved = JSON.parse(sessionStorage.getItem('scp') || 'null');
    if (saved && TRACKS[saved.id]) {
      const t = TRACKS[saved.id];
      current = t;
      audio.src = url(t.src);
      audio.currentTime = saved.t || 0;
      bar.classList.add('show');
      $('#pb-art').src = url(t.art);
      $('#pb-title').textContent = t.title;
      $('#pb-artist').textContent = t.artist;
      $('#pb-title').href = url(t.href);
      setTimeout(() => { if (canvas) drawWave(canvas, t.wave, 0); }, 50);
    }
  } catch (e) {}

  // On a track page, load the track's waveform immediately, before playback.
  if (!current && canvas) {
    const first = Object.values(TRACKS)[0];
    if (first && first.src) {
      current = first;
      audio.src = url(first.src);
      $('#pb-title').textContent = first.title;
      $('#pb-artist').textContent = first.artist;
      $('#pb-title').href = url(first.href);
      drawWave(canvas, first.wave, 0);
    }
  }
})();
