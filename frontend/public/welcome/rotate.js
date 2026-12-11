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

// [data-scroll-steps]: the section holds on screen and the scroll chooses the step.
for (const root of document.querySelectorAll('[data-scroll-steps]')) {
  const section = root.closest('section');
  const tabs = [...root.querySelectorAll('[data-to]')];
  const panes = [...root.querySelectorAll('[data-show]')];
  let at = -1, frame = 0;
  const show = (i) => {
    if (i === at) return;
    at = i;
    tabs.forEach((t, n) => { t.classList.toggle('is-on', n === i); t.setAttribute('aria-pressed', String(n === i)); });
    panes.forEach((p, n) => { p.classList.toggle('is-on', n === i); p.setAttribute('aria-hidden', String(n !== i)); });
  };
  const pinned = () => section.classList.contains('is-pinned');
  const top = () => parseFloat(section.style.getPropertyValue('--pin-top')) || 72;
  const range = () => section.offsetHeight - section.firstElementChild.offsetHeight;
  const read = () => {
    frame = 0;
    if (!pinned()) return;
    const done = Math.min(1, Math.max(0, (top() - section.getBoundingClientRect().top) / range()));
    show(Math.min(tabs.length - 1, Math.floor(done * tabs.length)));
  };
  const fit = () => {
    section.style.setProperty('--pin-top', `${document.querySelector('header')?.offsetHeight || 72}px`);
    section.classList.toggle('is-pinned', !still.matches && innerHeight >= 560);
    read();
  };
  tabs.forEach((t, n) => t.addEventListener('click', () => {
    if (!pinned()) return show(n);
    scrollTo({ top: section.getBoundingClientRect().top + scrollY - top() + range() * (n + 0.5) / tabs.length, behavior: 'smooth' });
  }));
  addEventListener('scroll', () => { frame ||= requestAnimationFrame(read); }, { passive: true });
  addEventListener('resize', fit);
  still.addEventListener('change', fit);
  show(0);
  fit();
}

// [data-queue]: a list in a continuous loop. The top row fades out upwards, the rest move up.
// The salary screen: the right side shows the month of the worker at the top of the list.
const rupees = (n) => `₹${n.toLocaleString('en-IN')}`;
function openMonth(app, row) {
  const pane = app.querySelector('.app__pane--open');
  const [code, unit, days, rate, ot, taken, monthly, left, from] = row.dataset.w.split('|');
  pane.classList.add('is-swap');
  setTimeout(() => {
    const [name, where] = pane.querySelectorAll('.fw-bar > b, .fw-bar > b + span');
    name.textContent = row.querySelector('.fw-who b').textContent;
    where.textContent = `${code} · ${unit}`;
    const [worked, extra, back] = pane.querySelectorAll('.fw-lines > .fw-line');
    worked.firstElementChild.textContent = `${days} days at ${rupees(+rate)}`;
    worked.lastElementChild.textContent = rupees(days * rate);
    extra.firstElementChild.textContent = `${ot} overtime hours at ₹100`;
    extra.lastElementChild.textContent = rupees(ot * 100);
    back.firstElementChild.textContent = taken ? `Advance taken back, from ${from}` : 'Advance taken back';
    back.lastElementChild.textContent = taken ? `−${rupees(+monthly)}` : rupees(0);
    const adv = pane.querySelector('.fw-adv');
    adv.style.visibility = taken ? '' : 'hidden';
    if (taken) {
      const [when, plan] = adv.querySelectorAll('.fw-line');
      when.lastElementChild.textContent = rupees(+taken);
      plan.firstElementChild.textContent = `${rupees(+monthly)} a month, from ${from}`;
      plan.lastElementChild.textContent = `${rupees(+left)} left`;
    }
    pane.querySelector('.fw-total b').textContent = row.querySelector('.fw-time').textContent;
    pane.classList.remove('is-swap');
  }, 300);
}

// [data-queue="ms"]: the top row leaves, the rest move up, it joins the end.
for (const box of document.querySelectorAll('[data-queue]')) {
  const track = box.firstElementChild;
  const app = box.closest('.app');
  const watch = app || box;
  let seen = false, held = false, busy = false;
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; }).observe(watch);
  watch.addEventListener('pointerenter', (e) => { held = e.pointerType === 'mouse'; });
  watch.addEventListener('pointerleave', () => { held = false; });
  setInterval(() => {
    if (!seen || held || busy || still.matches || document.hidden) return;
    busy = true;
    const first = track.firstElementChild;
    const timing = { duration: 700, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' };
    box.style.height = `${track.offsetHeight}px`; // the extra copy must not grow the box
    if (app) {
      first.classList.remove('is-on');
      first.nextElementSibling.classList.add('is-on');
      openMonth(app, first.nextElementSibling);
    }
    // a copy waits at the end, so the list never shows a gap while it moves
    const copy = first.cloneNode(true);
    track.append(copy);
    const fade = first.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, duration: 450 });
    const move = track.animate([{ transform: 'translateY(0)' }, { transform: `translateY(-${first.offsetHeight}px)` }], timing);
    move.onfinish = () => { first.remove(); fade.cancel(); move.cancel(); box.style.height = ''; busy = false; };
  }, Number(box.dataset.queue) || 1800);
}
