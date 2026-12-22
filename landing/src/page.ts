// The only script the visitor downloads: the header clock and the three tablet steps.
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/fonts.css';
import './themes/fams/fams.css';
import './page.css';

/* India time and the shift running now: Morning 8 am to 5 pm, Night 8 pm to 5 am */
const clock = document.querySelector<HTMLElement>('[data-clock]');
if (clock) {
  const part = (sel: string) => clock.querySelector<HTMLElement>(sel)!;
  const tick = () => {
    const now = new Date();
    const india = (options: Intl.DateTimeFormatOptions, locale: string) =>
      new Intl.DateTimeFormat(locale, {timeZone: 'Asia/Kolkata', minute: '2-digit', ...options}).format(now);
    const [h, m] = india({hour: '2-digit', hourCycle: 'h23'}, 'en-GB').split(':').map(Number);
    const mins = h * 60 + m;
    const shift = mins >= 480 && mins < 1020 ? 'Morning shift' : mins >= 1200 || mins < 300 ? 'Night shift' : '';
    part('[data-clock-text]').textContent = `${india({hour: 'numeric', hour12: true}, 'en-IN').toLowerCase()} · ${shift || 'Between shifts'}`;
    part('[data-clock-on]').hidden = !shift;
    part('[data-clock-off]').hidden = !!shift;
    clock.hidden = false;
    setTimeout(tick, 60_050 - (Date.now() % 60_000));
  };
  tick();
}

/* The steps play through once when they come into view, then stay put. A click or a key press takes over. */
const gate = document.querySelector<HTMLElement>('[data-steps]');
if (gate) {
  const views = [...gate.querySelectorAll<HTMLElement>('[data-step]')];
  const last = Math.max(...views.map(v => Number(v.dataset.step)));
  let timer = 0;
  const show = (step: number) => views.forEach(v => (v.hidden = Number(v.dataset.step) !== step));
  const play = (step: number) => {
    show(step);
    if (step < last) timer = window.setTimeout(play, 2400, step + 1);
  };
  const stop = () => {
    clearTimeout(timer);
    seen.disconnect();
  };
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      timer = window.setTimeout(play, 2400, 1);
    },
    {threshold: 0.5},
  );
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) seen.observe(gate);
  gate.addEventListener('focusin', stop);
  gate.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    const view = button?.closest<HTMLElement>('[data-step]');
    if (!button || !view) return;
    stop();
    const step = [...view.querySelectorAll('button')].indexOf(button);
    show(step);
    // the pressed button belongs to the step that just left: keep the focus on its twin
    views.find(v => Number(v.dataset.step) === step)?.querySelectorAll('button')[step]?.focus({preventScroll: true});
  });
}
