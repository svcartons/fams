import { useLayoutEffect, useRef } from 'react';

type Place = { x: number; w: number };
const TRAVEL_MS = 560;
/**
 * Where each bar's pill last stood, and the trip it is on. Changing tab draws a new page, and that page is drawn
 * again when its data arrives, so a new bar carries on from here instead of starting over or stopping short.
 */
const last = new Map<string, Place>();
const trips = new Map<string, { from: Place; at: number }>();

/** A round tab bar. The pill stretches towards the chosen tab, runs a little past it, and springs back. */
export function SlidingTabs<T extends string>({ name, tabs, active, onPick }: {
  /** What the bar is for, read out by screen readers */
  name: string;
  tabs: readonly { id: T; label: string }[];
  active: T;
  onPick: (id: T) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = pill.current;
    const place = () => {
      const tab = bar.current?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!el || !tab) return null;
      const to = { x: tab.offsetLeft, w: tab.offsetWidth };
      el.style.width = `${to.w}px`;
      el.style.transform = `translateX(${to.x}px)`;
      last.set(name, to);
      return to;
    };
    const before = last.get(name);
    const to = place();
    if (before && to && before.x !== to.x) trips.set(name, { from: before, at: performance.now() });
    const trip = trips.get(name);
    const done = trip ? performance.now() - trip.at : TRAVEL_MS;
    if (el && to && trip && done < TRAVEL_MS && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const { from } = trip;
      const at = (x: number, w: number, extra = {}) => ({ transform: `translateX(${x}px)`, width: `${w}px`, ...extra });
      const left = Math.min(from.x, to.x);
      const reach = Math.max(from.x + from.w, to.x + to.w) - left;
      const way = Math.sign(to.x - from.x);
      el.animate(
        [
          at(from.x, from.w, { easing: 'cubic-bezier(.3, 0, .4, 1)' }),
          at(left, reach, { offset: 0.3, easing: 'cubic-bezier(.2, .7, .3, 1)' }), // stretched over both tabs
          at(to.x + (way > 0 ? 9 : -4), to.w - 5, { offset: 0.56, easing: 'ease-in-out' }), // squeezed against the far side
          at(to.x + (way > 0 ? -4 : 0), to.w + 4, { offset: 0.78, easing: 'ease-in-out' }), // let go
          at(to.x, to.w),
        ],
        { duration: TRAVEL_MS },
      ).currentTime = done;
    }
    // Fonts arriving or a narrower window change the tabs' widths
    const watch = new ResizeObserver(place);
    if (bar.current) for (const tab of bar.current.querySelectorAll('button')) watch.observe(tab);
    return () => watch.disconnect();
  }, [active, name, tabs.length]);

  return (
    <div className="fams-tabs fams-no-print" role="group" aria-label={name} ref={bar}>
      <span className="fams-tabs-pill" aria-hidden="true" ref={pill} />
      {tabs.map((t) => (
        <button key={t.id} type="button" className="fams-tab" data-active={active === t.id} aria-current={active === t.id ? 'page' : undefined} onClick={() => onPick(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
