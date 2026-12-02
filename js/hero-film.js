// Direction B hero: the film strip tilts a touch toward the pointer, a warm
// light leak follows it across the photo, and the strip advances as the
// page scrolls. Does nothing with reduced motion.
(() => {
  const film = document.querySelector('.film');
  if (!film || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const zone = film.closest('.hero-b') || film;
  const finePointer = matchMedia('(pointer: fine)').matches;

  if (finePointer) {
    zone.addEventListener('pointermove', (e) => {
      const r = film.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      const cx = Math.max(-1, Math.min(1, x * 2 - 1));
      const cy = Math.max(-1, Math.min(1, y * 2 - 1));
      film.style.setProperty('--tilt-y', `${cx * 4}deg`);
      film.style.setProperty('--tilt-x', `${-cy * 3}deg`);
      film.style.setProperty('--leak-x', `${Math.round(x * 100)}%`);
      film.style.setProperty('--leak-y', `${Math.round(y * 100)}%`);
    });
    zone.addEventListener('pointerleave', () => {
      for (const p of ['--tilt-x', '--tilt-y', '--leak-x', '--leak-y']) film.style.removeProperty(p);
    });
  } else {
    // Touch: let the leak drift slowly on its own.
    let t = 0;
    const drift = () => {
      t += 0.004;
      film.style.setProperty('--leak-x', `${50 + Math.sin(t) * 40}%`);
      film.style.setProperty('--leak-y', `${30 + Math.cos(t * 0.7) * 25}%`);
      requestAnimationFrame(drift);
    };
    requestAnimationFrame(drift);
  }

  // Advance the strip as the hero scrolls away, like winding on a frame.
  let ticking = false;
  addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const r = film.getBoundingClientRect();
      const progress = Math.max(0, Math.min(1, -r.top / innerHeight + 0.2));
      film.style.setProperty('--advance', `${-progress * r.height * 0.25}px`);
    });
  }, { passive: true });
})();
