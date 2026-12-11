import { useEffect, useState } from 'react';
import { User } from 'lucide-react';

export type GateStatus = 'waiting' | 'checking' | 'in';

const ist = (options: Intl.DateTimeFormatOptions, now: Date) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ...options }).format(now);

/** Made-up workers: this screen is shown before sign-in, so it must never carry real ones. */
const EXAMPLE = [
  { id: 'LS', name: 'Lakshmi S', unit: 'Printing', time: '7:51 am', tint: '#bbf7d0' },
  { id: 'MA', name: 'Murugan A', unit: 'Corrugation', time: '7:46 am', tint: '#fde68a' },
  { id: 'MP', name: 'Meena P', unit: 'Packing line 1', time: '7:58 am', tint: '#fecaca' },
  { id: 'SV', name: 'Selvam V', unit: 'Dispatch', time: '7:40 am', tint: '#e9d5c3' },
  { id: 'AN', name: 'Anand N', unit: 'Die cutting', time: '7:55 am', tint: '#c7e9f2' },
];

const STATUS: Record<GateStatus, string> = { waiting: 'At the gate', checking: 'Checking', in: 'In' };

function initials(name: string) {
  const parts = name.split(/[\s._@-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase();
}

/**
 * The right half of the sign-in screen: the factory gate. Example workers file past in a loop,
 * and whoever is signing in is first in line, checked in like everyone else.
 */
export function GatePanel({ name, status }: { name: string; status: GateStatus }) {
  const [now, setNow] = useState(() => new Date());
  const [queue, setQueue] = useState(EXAMPLE);
  const [moving, setMoving] = useState(false);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    if (held || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const loop = window.setInterval(() => setMoving(true), 2400);
    return () => window.clearInterval(loop);
  }, [held]);

  const next = () => {
    setMoving(false);
    setQueue(([first, ...rest]) => [...rest, first]);
  };

  const time = ist({ hour: 'numeric', minute: '2-digit', hour12: true }, now);
  const typed = name.trim();

  return (
    <aside className="fams-gate" aria-hidden="true" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)}>
      <img className="fams-gate-mark" src="/images/fams-mark.png" alt="" />
      <div className="fams-gate-inner">
        <p className="fams-gate-clock">{time}</p>
        <p className="fams-gate-date">{ist({ weekday: 'long', day: 'numeric', month: 'long' }, now)}, India time</p>

        <div className={`fams-gate-you is-${status}`}>
          <span className="fams-gate-face">{typed ? initials(typed) : <User size={20} />}</span>
          <span className="fams-gate-who">
            <b>{typed || 'You'}</b>
            <span>{status === 'in' ? `Checked in at ${time}` : status === 'checking' ? 'Looking you up' : 'Sign in to check in'}</span>
          </span>
          <span className="fams-gate-chip">{STATUS[status]}</span>
        </div>

        <div className="fams-gate-list">
          <p>Example gate feed</p>
          <div className="fams-gate-window">
            <div className={`fams-gate-track${moving ? ' is-moving' : ''}`} onTransitionEnd={(e) => e.target === e.currentTarget && next()}>
              {queue.map((worker) => (
                <div className="fams-gate-row" key={worker.id}>
                  <span className="fams-gate-av" style={{ background: worker.tint }}>{worker.id}</span>
                  <span className="fams-gate-who"><b>{worker.name}</b><span>{worker.unit}</span></span>
                  <span className="fams-gate-time">{worker.time}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
