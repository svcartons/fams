// Rotates the items inside [data-rotate]: buttons [data-to] choose which [data-show] is on screen.
// Moves on by itself while the section is visible; stops for hover, keyboard focus, the pause
// button and for people who ask their device for less motion.
const still = matchMedia('(prefers-reduced-motion: reduce)');
for (const root of document.querySelectorAll('[data-rotate]')) {
  const tabs = [...root.querySelectorAll('[data-to]')];
  const panes = [...root.querySelectorAll('[data-show]')];
  const words = [...root.querySelectorAll('[data-word]')];
  const pause = root.querySelector('[data-pause]');
  const step = Number(root.dataset.rotate) || 4000;
  let at = 0, timer = 0, held = false, seen = false, stopped = false;
  const running = () => seen && !held && !stopped && !still.matches;
  const show = (i) => {
    at = (i + tabs.length) % tabs.length;
    tabs.forEach((t, n) => { t.classList.toggle('is-on', n === at); t.setAttribute('aria-pressed', String(n === at)); });
    panes.forEach((p, n) => { p.classList.toggle('is-on', n === at); p.setAttribute('aria-hidden', String(n !== at)); });
    words.forEach((w, n) => w.classList.toggle('is-on', n === at));
  };
  const plan = () => {
    clearTimeout(timer);
    root.classList.remove('is-running');
    if (!running()) return;
    void root.offsetWidth; // restart the progress line from empty
    root.classList.add('is-running');
    timer = setTimeout(() => { show(at + 1); plan(); }, step);
  };
  root.style.setProperty('--step', `${step}ms`);
  tabs.forEach((t, n) => t.addEventListener('click', () => { show(n); plan(); }));
  root.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { held = true; plan(); } });
  root.addEventListener('pointerleave', () => { held = false; plan(); });
  root.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) { held = true; plan(); } });
  root.addEventListener('focusout', () => { held = false; plan(); });
  pause?.addEventListener('click', () => {
    stopped = !stopped;
    pause.textContent = stopped ? 'Play' : 'Pause';
    plan();
  });
  if (still.matches && pause) pause.hidden = true;
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; plan(); }, { threshold: 0.4 }).observe(root);
  show(0);
}
