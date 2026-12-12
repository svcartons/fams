import { useEffect, useState } from 'react';

export type GateStatus = 'waiting' | 'checking' | 'in';

const ist = (options: Intl.DateTimeFormatOptions, now: Date) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options }).format(now);

/** Made-up workers: this screen is shown before sign-in, so it must never carry real ones. */
const WORKERS = [
  { id: 'LS', name: 'Lakshmi S', unit: 'W07 · Printing', time: '7:51 am', tint: '#bbf7d0', chip: 'in' },
  { id: 'MA', name: 'Murugan A', unit: 'W12 · Corrugation', time: '7:46 am', tint: '#fde68a', chip: 'in' },
  { id: 'MP', name: 'Meena P', unit: 'W15 · Packing line 1', time: '7:58 am', tint: '#fecaca', chip: 'check' },
  { id: 'SV', name: 'Selvam V', unit: 'W21 · Dispatch', time: '7:40 am', tint: '#e9d5c3', chip: 'in' },
  { id: 'AN', name: 'Anand N', unit: 'W28 · Die cutting', time: '7:55 am', tint: '#c7e9f2', chip: 'in' },
  { id: 'RK', name: 'Ravi Kumar', unit: 'W01 · Packing line 2', time: '8:58 am', tint: '#c7d7fe', chip: 'late' },
] as const;

const CHIP = { in: 'In', check: 'Check photo', late: 'Late 58 min' } as const;

function initials(name: string) {
  const parts = name.split(/[\s._@-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase();
}

/**
 * The right half of the sign-in screen: the FAMS Today screen in an app window. The gate list
 * moves in a loop; once a username is typed, that person is the newest arrival at the top.
 */
export function GatePanel({ name, status }: { name: string; status: GateStatus }) {
  const [now, setNow] = useState(() => new Date());
  const [queue, setQueue] = useState<readonly (typeof WORKERS)[number][]>(WORKERS);
  const [moving, setMoving] = useState(false);
  const [held, setHeld] = useState(false);
  const typed = name.trim();

  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 15000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    if (held || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const loop = window.setInterval(() => setMoving(true), 2600);
    return () => window.clearInterval(loop);
  }, [held]);

  const time = ist({ hour: 'numeric', minute: '2-digit', hour12: true }, now).toLowerCase();

  return (
    <aside className="fams-gate" aria-hidden="true">
      <div className="fams-gate-copy">
        <h2>Every check-in at the gate, counted for pay. <span>Hours, overtime and advances add up to each worker&rsquo;s salary.</span></h2>
      </div>

      <div className="fams-gate-stage">
      <div className="fams-gate-pay">
        <span className="fams-gate-pay-head"><span>December pay</span><span className="fams-gate-chip is-wait">Ready</span></span>
        <b>₹14,800</b>
        <span className="fams-gate-pay-lines"><span>26 days · 12 h OT</span><span>Advance −₹2,000</span></span>
      </div>
      <div className="fams-gate-app" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
        <div className="fams-gate-bar">
          <span className="fams-gate-dots"><i /><i /><i /></span>
          <b>Today</b>
          <span className="fams-gate-muted">{ist({ day: 'numeric', month: 'long' }, now)}</span>
          <span className="fams-gate-sp" />
        </div>
        <div className="fams-gate-sum"><b>42</b> on site <i>·</i> <b>3</b> late <i>·</i> <b>1</b> to check</div>

        {typed && (
          <div className={`fams-gate-row fams-gate-you is-${status}`}>
            <span className="fams-gate-av">{initials(typed)}</span>
            <span className="fams-gate-who"><b>{typed}</b><span>{status === 'in' ? 'Checked in' : 'At the gate'}</span></span>
            <span className="fams-gate-time">{status === 'in' ? time : ''}</span>
            <span className={`fams-gate-chip is-${status === 'in' ? 'in' : 'wait'}`}>{status === 'in' ? 'In' : status === 'checking' ? 'Checking…' : 'Arriving'}</span>
          </div>
        )}

        <div className="fams-gate-window">
          <div className={`fams-gate-track${moving ? ' is-moving' : ''}`}
            onTransitionEnd={(e) => { if (e.target === e.currentTarget) { setMoving(false); setQueue(([first, ...rest]) => [...rest, first]); } }}>
            {queue.map((w) => (
              <div className="fams-gate-row" key={w.id}>
                <span className="fams-gate-av" style={{ background: w.tint }}>{w.id}</span>
                <span className="fams-gate-who"><b>{w.name}</b><span>{w.unit}</span></span>
                <span className="fams-gate-time">{w.time}</span>
                <span className={`fams-gate-chip is-${w.chip}`}>{CHIP[w.chip]}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
      </div>
    </aside>
  );
}
