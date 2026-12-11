import re
p='index.html'; s=open(p).read()
def sub(a,b,n=1):
    global s
    assert s.count(a)==n,(a,s.count(a)); s=s.replace(a,b)
# gate follows the scroll
sub('<div class="grid gate-grid" data-rotate="3500">','<div class="grid gate-grid" data-scroll-steps>')
a=s.index('          <button type="button" class="btn btn--secondary rt-pause" data-pause>'); b=s.index('\n',a)+1
s=s[:a]+s[b:]
sub('<i aria-hidden="true"></i>','',8)
sub('data-rotate="4500"','data-rotate="3000"')
# hero list: a queue that moves up
sub('<div data-ly-steps="900">','<div class="queue" data-queue><div class="queue__track">')
sub('<span class="fw-chip fw-chip--in">In</span></div>\n          </div>\n        </div>\n      </div>\n    </div></div>',
    '<span class="fw-chip fw-chip--in">In</span></div>\n          </div></div>\n        </div>\n      </div>\n    </div></div>')
sub('<div class="fw-row is-on" data-step>','<div class="fw-row">')
sub(' .fw-today [data-ly-steps] > .fw-row:nth-child(n+3) { display: none; }','')
# styles
a=s.index('.rt-step i, .rt-q i {'); b=s.index('.rt-pause { margin-top')
s=s[:a]+s[b:]
sub('.rt-pane { grid-area: 1 / 1; min-height: 0; opacity: 0; transform: translateY(24px) scale(.97); transition: opacity .5s ease, transform .7s cubic-bezier(.16,1,.3,1); }',
    '.rt-pane { grid-area: 1 / 1; min-height: 0; opacity: 0; transform: translateY(28px) scale(.97); transition: opacity .7s ease, transform .8s cubic-bezier(.16,1,.3,1), visibility .7s; }')
a='@media (prefers-reduced-motion: reduce) { .rt-pane'
s=s.replace(a,'''/* the 3 steps hold on screen while the page scrolls (rotate.js adds is-pinned) */
#gate.is-pinned { height: 300svh; min-height: 0; padding-block: 0; overflow: visible; }
#gate.is-pinned > .wrap { position: sticky; top: var(--pin-top, 72px); height: calc(100svh - var(--pin-top, 72px)); display: flex; flex-direction: column; justify-content: center; }
#gate.is-pinned .gate-grid { width: 100%; }
@media (max-width: 1023px) { #gate.is-pinned .gate-grid { row-gap: 0; } #gate.is-pinned .rt-stage { height: min(340px, 40svh); margin-top: var(--s-3); } }
/* the hero list: the top row leaves, the rest move up, it joins the end */
.queue { overflow: hidden; }
@media (max-width: 639px) { .queue { max-height: 112px; } }
'''+a)
open(p,'w').write(s)

js=open('rotate.js').read()
js+='''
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
for (const box of document.querySelectorAll('[data-queue]')) {
  const track = box.firstElementChild;
  let seen = false, held = false, busy = false;
  box.style.height = matchMedia('(max-width: 639px)').matches ? '' : `${track.offsetHeight}px`;
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; }).observe(box);
  box.addEventListener('pointerenter', (e) => { held = e.pointerType === 'mouse'; });
  box.addEventListener('pointerleave', () => { held = false; });
  setInterval(() => {
    if (!seen || held || busy || still.matches || document.hidden) return;
    busy = true;
    const first = track.firstElementChild;
    const timing = { duration: 700, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' };
    // a copy waits at the end, so the list never shows a gap while it moves
    const copy = first.cloneNode(true);
    track.append(copy);
    const fade = first.animate([{ opacity: 1 }, { opacity: 0 }], { ...timing, duration: 450 });
    const move = track.animate([{ transform: 'translateY(0)' }, { transform: `translateY(-${first.offsetHeight}px)` }], timing);
    move.onfinish = () => { first.remove(); fade.cancel(); move.cancel(); busy = false; };
  }, 1800);
}
'''
open('rotate.js','w').write(js)
