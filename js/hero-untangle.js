// Direction A hero: a band of threads, knotted on the left and resolved
// into straight lines on the right. The pointer (or a finger) combs the
// threads straight where it passes, and scrolling the hero away straightens
// them a little more. With reduced motion it draws one still frame.
(() => {
  const band = document.querySelector('.untangle');
  if (!band) return;
  const canvas = band.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const LINES = 15;
  const ACCENT_LINE = 9;
  // Per-line wave settings, fixed so the knot looks the same on every visit.
  const waves = Array.from({ length: LINES }, (_, i) => ({
    a: 0.9 + ((i * 37) % 11) / 10,
    f1: 2.1 + ((i * 13) % 7) * 0.35,
    f2: 4.3 + ((i * 29) % 5) * 0.5,
    p1: i * 1.7,
    p2: i * 2.9,
  }));

  let w = 0, h = 0, dpr = 1;
  let ink = '#151515', accent = '#2f55ff';
  let pointer = { x: -1, y: -1, strength: 0, target: 0 };
  let scroll = 0;
  let intro = still ? 1 : 0; // 0 = fully knotted, 1 = settled
  let t = 0;
  let running = false;
  let last = 0;

  function readColors() {
    const css = getComputedStyle(document.documentElement);
    ink = css.getPropertyValue('--text').trim() || ink;
    accent = css.getPropertyValue('--accent').trim() || accent;
  }

  function resize() {
    const r = band.getBoundingClientRect();
    dpr = Math.min(devicePixelRatio || 1, 2);
    w = r.width; h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  const smooth = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };

  function draw() {
    ctx.clearRect(0, 0, w, h);
    const gap = Math.min(10, h / (LINES + 6));
    const mid = h / 2;
    const amp = h * 0.36 * (1 - scroll * 0.55);
    // Where the threads finish straightening, as a share of the width.
    // The intro sweeps it in from off the right edge.
    const e1 = 0.72 + (1 - intro) * 0.6;
    const e0 = 0.12 + (1 - intro) * 0.6;
    const reach = Math.max(120, w * 0.14);

    for (let i = 0; i < LINES; i++) {
      const wv = waves[i];
      const base = mid + (i - (LINES - 1) / 2) * gap;
      const isAccent = i === ACCENT_LINE;
      ctx.beginPath();
      for (let x = -10; x <= w + 10; x += 6) {
        const u = x / w;
        let knot = 1 - smooth(e0, e1, u);
        if (pointer.strength > 0.001) {
          const d = (x - pointer.x) / reach;
          knot *= 1 - pointer.strength * Math.exp(-d * d) * 0.92;
        }
        const n =
          Math.sin(u * wv.f1 * Math.PI + wv.p1 + t * 0.9) * 0.6 +
          Math.sin(u * wv.f2 * Math.PI + wv.p2 - t * 0.6) * 0.4;
        // Knotted threads also drift toward the middle, so they cross.
        const y = base + (mid - base) * knot * 0.6 + n * amp * wv.a * knot * 0.55;
        x < 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.strokeStyle = isAccent ? accent : ink;
      ctx.globalAlpha = isAccent ? 1 : 0.28;
      ctx.lineWidth = isAccent ? 2 : 1;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    t += dt * 0.35;
    if (intro < 1) intro = Math.min(1, intro + dt / 1.6);
    pointer.strength += (pointer.target - pointer.strength) * Math.min(1, dt * 5);
    draw();
    if (running) requestAnimationFrame(frame);
  }

  function start() {
    if (running || still) return;
    running = true;
    last = performance.now();
    requestAnimationFrame(frame);
  }

  function stop() { running = false; }

  band.addEventListener('pointermove', (e) => {
    const r = band.getBoundingClientRect();
    pointer.x = e.clientX - r.left;
    pointer.y = e.clientY - r.top;
    pointer.target = 1;
  });
  band.addEventListener('pointerleave', () => { pointer.target = 0; });
  band.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') pointer.target = 0;
  });

  addEventListener('scroll', () => {
    const r = band.getBoundingClientRect();
    scroll = Math.min(1, Math.max(0, 1 - r.bottom / innerHeight));
    if (still) draw();
  }, { passive: true });

  new IntersectionObserver(([entry]) => {
    entry.isIntersecting ? start() : stop();
  }).observe(band);

  new ResizeObserver(resize).observe(band);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readColors(); draw(); });
  readColors();
  resize();
})();
