/* ==========================================================================
   Now playing
   Shows what Jackson is listening to on Spotify, three ways:

     NowPlaying.mountVinyl(el)   a record that spins while a song plays
     NowPlaying.mountDot()       a status dot by the name in the header that
                                 opens a mini player card
     NowPlaying.mountBars(el)    equalizer bars with the track name

   Where the data comes from:
   - If the page has <meta name="now-playing-endpoint" content="https://...">,
     it polls that URL (the Cloudflare Worker in worker/, which keeps the
     Spotify keys off this static site). The Worker returns the shape below.
   - Otherwise, if it has <meta name="now-playing-lastfm" content="user:apikey">,
     it polls Last.fm's public API straight from the browser.
   - Otherwise it plays mock data, so the widgets work before any keys exist.

   Track shape every source is turned into:
     { state: 'playing' | 'paused' | 'idle',
       title, artist, album, art (image URL), url (link to the song),
       progressMs, durationMs (null when unknown), color (hex or null) }
   'idle' means nothing is on right now; the track is the last one played.
   ========================================================================== */

(function () {
  'use strict';

  const POLL_MS = 20000;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- Mock data ---------------------------------------------------- */

  // Made-up songs with generated covers, so nothing here pretends to be real.
  function cover(a, b, shape) {
    const shapes = {
      sun: `<circle cx="150" cy="170" r="70" fill="${b}"/><rect y="190" width="300" height="110" fill="${a}" opacity=".55"/>`,
      rings: `<circle cx="150" cy="150" r="110" fill="none" stroke="${b}" stroke-width="18"/><circle cx="150" cy="150" r="58" fill="none" stroke="${b}" stroke-width="18" opacity=".7"/>`,
      waves: `<path d="M0 120 Q75 70 150 120 T300 120 V300 H0Z" fill="${b}" opacity=".8"/><path d="M0 190 Q75 140 150 190 T300 190 V300 H0Z" fill="${b}"/>`,
      grid: `<g fill="${b}">${[0, 1, 2].map((r) => [0, 1, 2].map((c) => `<rect x="${40 + c * 80}" y="${40 + r * 80}" width="60" height="60" rx="${(r + c) % 2 ? 30 : 6}"/>`).join('')).join('')}</g>`,
    };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}" stop-opacity=".6"/></linearGradient></defs><rect width="300" height="300" fill="${a}"/><rect width="300" height="300" fill="url(#g)"/>${shapes[shape]}</svg>`;
    return 'data:image/svg+xml,' + encodeURIComponent(svg);
  }

  const MOCK_TRACKS = [
    { title: 'Paper Planes at Dusk', artist: 'The Quiet Hours', album: 'Low Light', color: '#ff7a45', art: cover('#2b1a3d', '#ff7a45', 'sun'), durationMs: 214000, bpm: 92 },
    { title: 'Glass Elevator', artist: 'Mirela Vance', album: 'Floors', color: '#3ec7b0', art: cover('#0f2e2c', '#3ec7b0', 'rings'), durationMs: 187000, bpm: 124 },
    { title: 'Undertow', artist: 'Harbor & Pine', album: 'Saltwater Letters', color: '#5b8cff', art: cover('#0d1b3a', '#5b8cff', 'waves'), durationMs: 243000, bpm: 76 },
    { title: 'Neon Crosswalk', artist: 'Kitebox', album: 'City Static', color: '#ff4fa3', art: cover('#2a0d22', '#ff4fa3', 'grid'), durationMs: 198000, bpm: 138 },
  ];

  const mock = {
    index: 0,
    state: 'playing',
    progressMs: 42000,
    startedAt: Date.now(),
    snapshot() {
      const t = MOCK_TRACKS[this.index];
      let progress = this.progressMs;
      if (this.state === 'playing') {
        progress += Date.now() - this.startedAt;
        if (progress >= t.durationMs) {
          // Roll on to the next song, like a real queue would.
          this.index = (this.index + 1) % MOCK_TRACKS.length;
          this.progressMs = 0;
          this.startedAt = Date.now();
          return this.snapshot();
        }
      }
      return { ...t, state: this.state, url: '#', progressMs: progress };
    },
    set(state) {
      this.progressMs = this.snapshot().progressMs;
      this.startedAt = Date.now();
      this.state = state;
    },
    next() {
      this.index = (this.index + 1) % MOCK_TRACKS.length;
      this.progressMs = 0;
      this.startedAt = Date.now();
      if (this.state === 'idle') this.state = 'playing';
    },
  };

  /* ---------- Live sources ------------------------------------------------- */

  const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content.trim() || '';

  async function fromWorker(endpoint) {
    const res = await fetch(endpoint, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Now playing endpoint answered ${res.status}`);
    return res.json();
  }

  async function fromLastfm(config) {
    const [user, key] = config.split(':');
    const url = `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${encodeURIComponent(user)}&api_key=${encodeURIComponent(key)}&format=json&limit=1`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Last.fm answered ${res.status}`);
    const t = (await res.json()).recenttracks?.track?.[0];
    if (!t) return null;
    const art = (t.image || []).find((i) => i.size === 'extralarge')?.['#text'] || '';
    return {
      state: t['@attr']?.nowplaying === 'true' ? 'playing' : 'idle',
      title: t.name,
      artist: t.artist?.['#text'] || '',
      album: t.album?.['#text'] || '',
      art,
      url: t.url,
      progressMs: null,
      durationMs: null,
      color: null,
    };
  }

  /* ---------- Store ---------------------------------------------------------- */

  const listeners = new Set();
  let current = null;
  let source = 'mock';
  let pollTimer = null;

  function emit(track) {
    current = track;
    listeners.forEach((fn) => fn(track));
  }

  async function poll() {
    try {
      if (source === 'mock') emit(mock.snapshot());
      else if (source === 'worker') emit(await withColor(await fromWorker(meta('now-playing-endpoint'))));
      else if (source === 'lastfm') emit(await withColor(await fromLastfm(meta('now-playing-lastfm'))));
    } catch (err) {
      console.warn('[now-playing]', err);
    }
  }

  function start() {
    source = meta('now-playing-endpoint') ? 'worker' : meta('now-playing-lastfm') ? 'lastfm' : 'mock';
    clearInterval(pollTimer);
    poll();
    // Mock data is local, so it can tick every second; live sources poll gently.
    pollTimer = setInterval(poll, source === 'mock' ? 1000 : POLL_MS);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) poll();
    });
  }

  function subscribe(fn) {
    listeners.add(fn);
    if (current) fn(current);
    return () => listeners.delete(fn);
  }

  // Album art color, for tinting each widget to match the song. Needs the image
  // host to allow CORS (Spotify's and Last.fm's image hosts do); if it doesn't,
  // the widget keeps the site's accent color.
  const colorCache = new Map();
  async function withColor(track) {
    if (!track || track.color || !track.art) return track;
    if (!colorCache.has(track.art)) colorCache.set(track.art, averageColor(track.art).catch(() => null));
    return { ...track, color: await colorCache.get(track.art) };
  }

  function averageColor(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 16;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 16, 16);
        const d = ctx.getImageData(0, 0, 16, 16).data;
        // Favour colorful pixels over greys, so the tint isn't muddy.
        let r = 0, g = 0, b = 0, w = 0;
        for (let i = 0; i < d.length; i += 4) {
          const max = Math.max(d[i], d[i + 1], d[i + 2]);
          const sat = max ? (max - Math.min(d[i], d[i + 1], d[i + 2])) / max : 0;
          const weight = 0.05 + sat * sat;
          r += d[i] * weight; g += d[i + 1] * weight; b += d[i + 2] * weight; w += weight;
        }
        const hex = (v) => Math.round(v / w).toString(16).padStart(2, '0');
        resolve(`#${hex(r)}${hex(g)}${hex(b)}`);
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  /* ---------- Helpers -------------------------------------------------------- */

  function el(tag, className, html) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html != null) node.innerHTML = html;
    return node;
  }

  const fmt = (ms) => {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  const statusLabel = (t) =>
    t.state === 'playing' ? 'Listening now' : t.state === 'paused' ? 'Paused' : 'Last played';

  function setText(root, sel, text) {
    const node = root.querySelector(sel);
    if (node && node.textContent !== text) node.textContent = text;
  }

  function setArt(img, t) {
    if (img.getAttribute('src') !== t.art) {
      img.src = t.art;
      img.alt = `${t.album || t.title} cover`;
    }
  }

  function tint(root, t) {
    if (t.color) root.style.setProperty('--np-tint', t.color);
    else root.style.removeProperty('--np-tint');
  }

  /* ---------- 1. Spinning vinyl --------------------------------------------- */

  function mountVinyl(host) {
    const root = el('div', 'np-vinyl');
    root.innerHTML = `
      <div class="np-vinyl__deck" aria-hidden="true">
        <div class="np-vinyl__record">
          <img class="np-vinyl__label" src="" alt="">
        </div>
        <div class="np-vinyl__arm"><span></span></div>
      </div>
      <div class="np-vinyl__info" aria-live="polite">
        <p class="np-status"></p>
        <a class="np-vinyl__title" href="#"></a>
        <p class="np-vinyl__artist"></p>
        <div class="np-progress" hidden><span></span></div>
      </div>`;
    host.append(root);
    const label = root.querySelector('.np-vinyl__label');
    const link = root.querySelector('.np-vinyl__title');
    const bar = root.querySelector('.np-progress');

    subscribe((t) => {
      root.dataset.state = t.state;
      tint(root, t);
      setArt(label, t);
      setText(root, '.np-status', statusLabel(t));
      setText(root, '.np-vinyl__title', t.title);
      setText(root, '.np-vinyl__artist', t.artist);
      link.href = t.url || '#';
      bar.hidden = !t.durationMs;
      if (t.durationMs) bar.firstElementChild.style.width = `${(t.progressMs / t.durationMs) * 100}%`;
    });
  }

  /* ---------- 2. Header status dot + mini player ---------------------------- */

  function mountDot() {
    const logo = document.querySelector('header nav .logo');
    if (!logo || logo.parentElement.classList.contains('np-brand')) return;
    const brand = el('div', 'np-brand');
    logo.replaceWith(brand);
    brand.append(logo);

    const button = el('button', 'np-dot');
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    button.setAttribute('aria-controls', 'np-card');
    button.innerHTML = '<span class="np-dot__light" aria-hidden="true"></span><span class="np-dot__text"></span>';

    const card = el('div', 'np-card');
    card.id = 'np-card';
    card.hidden = true;
    card.innerHTML = `
      <img class="np-card__art" src="" alt="">
      <div class="np-card__body">
        <p class="np-status"></p>
        <p class="np-card__title"></p>
        <p class="np-card__artist"></p>
        <div class="np-card__time" hidden>
          <span class="np-card__elapsed"></span>
          <div class="np-progress"><span></span></div>
          <span class="np-card__total"></span>
        </div>
        <a class="np-card__link" href="#" target="_blank" rel="noopener">Open in Spotify</a>
      </div>`;
    brand.append(button, card);

    const open = (yes) => {
      card.hidden = !yes;
      button.setAttribute('aria-expanded', String(yes));
    };
    button.addEventListener('click', () => open(card.hidden));
    document.addEventListener('click', (e) => {
      if (!brand.contains(e.target)) open(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !card.hidden) {
        open(false);
        button.focus();
      }
    });

    subscribe((t) => {
      brand.dataset.state = t.state;
      tint(brand, t);
      const short = t.state === 'playing' ? 'Listening' : t.state === 'paused' ? 'Paused' : 'Offline';
      setText(button, '.np-dot__text', short);
      button.setAttribute('aria-label', `${statusLabel(t)}: ${t.title} by ${t.artist}`);
      setArt(card.querySelector('.np-card__art'), t);
      setText(card, '.np-status', statusLabel(t));
      setText(card, '.np-card__title', t.title);
      setText(card, '.np-card__artist', t.artist);
      card.querySelector('.np-card__link').href = t.url || '#';
      const time = card.querySelector('.np-card__time');
      time.hidden = !t.durationMs;
      if (t.durationMs) {
        setText(card, '.np-card__elapsed', fmt(t.progressMs));
        setText(card, '.np-card__total', fmt(t.durationMs));
        time.querySelector('.np-progress span').style.width = `${(t.progressMs / t.durationMs) * 100}%`;
      }
    });
  }

  /* ---------- 3. Equalizer bars --------------------------------------------- */

  // Spotify no longer gives new apps a song's energy or tempo, so the bars are
  // drawn, not measured: smooth noise per bar, sped up for upbeat mock songs.
  function mountBars(host, count = 28) {
    const root = el('div', 'np-bars');
    root.innerHTML = `
      <div class="np-bars__eq" aria-hidden="true">${'<span></span>'.repeat(count)}</div>
      <p class="np-bars__line" aria-live="polite">
        <span class="np-status"></span>
        <a class="np-bars__title" href="#"></a>
        <span class="np-bars__artist"></span>
      </p>`;
    host.append(root);
    const bars = [...root.querySelectorAll('.np-bars__eq span')];
    const seeds = bars.map((_, i) => ({ a: Math.random() * 6.28, b: Math.random() * 6.28, f: 0.7 + Math.random() * 0.9, i }));
    let track = null;
    let level = 0; // eases between 0 (stopped) and 1 (playing)

    function frame(now) {
      const playing = track?.state === 'playing' && !reduceMotion.matches;
      level += ((playing ? 1 : 0) - level) * 0.06;
      const speed = (track?.bpm || 110) / 110;
      const t = (now / 1000) * speed;
      const beat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2 * 0.9)), 6); // a soft pulse on the beat
      for (const s of seeds) {
        // Lower bars (bass) move slower and bigger, higher ones quicker and smaller.
        const pos = s.i / (bars.length - 1);
        const wobble =
          0.5 + 0.28 * Math.sin(t * s.f * (2 + pos * 5) + s.a) + 0.18 * Math.sin(t * s.f * (5 + pos * 9) + s.b);
        const shape = 1 - pos * 0.45;
        const h = 0.08 + level * Math.min(1, wobble * shape + beat * (1 - pos) * 0.35);
        bars[s.i].style.transform = `scaleY(${h.toFixed(3)})`;
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    subscribe((t) => {
      track = t;
      root.dataset.state = t.state;
      tint(root, t);
      setText(root, '.np-status', statusLabel(t));
      setText(root, '.np-bars__title', t.title);
      setText(root, '.np-bars__artist', t.artist);
      root.querySelector('.np-bars__title').href = t.url || '#';
    });
  }

  /* ---------- Public API ------------------------------------------------------ */

  window.NowPlaying = {
    mountVinyl,
    mountDot,
    mountBars,
    subscribe,
    get source() {
      return source;
    },
    // Controls for the prototype page's mock data.
    mock: {
      play: () => (mock.set('playing'), poll()),
      pause: () => (mock.set('paused'), poll()),
      stop: () => (mock.set('idle'), poll()),
      next: () => (mock.next(), poll()),
    },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
