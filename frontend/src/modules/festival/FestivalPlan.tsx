import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Phone, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { DataPanel, SkeletonRows } from '../../app/components/layout/PageShell';
import { useShownAgain } from '../../app/components/ui/TabPane';
import { Modal } from '../../app/components/ui/FormField';
import { addHolidays, endFestivalPlan, getFestival, setFestivalAnswer, setFestivalNeeded, startFestivalPlan, type FestivalAnswer, type FestivalData, type FestivalWorker } from './api';
import { count, daysLate, expected, isLate, isShort } from './plan';
import { LoadError } from '../leave/LoadError';
import './festival.css';

type Running = Extract<FestivalData, { plan: { id: string } }>;

const FESTIVALS = ['Pongal / Sankranti', 'Holi', 'Ugadi', 'Eid', 'Dasara', 'Diwali', 'Chhath', 'Harvest'];
const CHART_PX = 150;
const REFRESH_MS = 60_000;

const at = (date: string) => new Date(`${date}T12:00:00`);
const fmt = (date: string) => at(date).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const people = (n: number) => `${n} worker${n === 1 ? '' : 's'}`;
const dayWord = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const message = (err: unknown) => (err as Error)?.message || 'Something went wrong';

/** The second tab of Leave and holidays. `actions` is the place on the page for its button. */
export function FestivalPlan({ active, actions }: { active: boolean; actions: HTMLElement | null }) {
  // The question about holidays opens by itself once, when a plan has just been started
  const [justStarted, setJustStarted] = useState(false);
  const [data, setData] = useState<FestivalData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getFestival()
        .then((d) => {
          setData(d);
          setError(null);
        })
        .catch((err) => setError(message(err))),
    []
  );

  useEffect(() => void load(), [load]);
  // The other tab may have changed the holidays
  useShownAgain(active, load);
  // Answers arrive from the kiosk while this is open
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => !document.hidden && void load(), REFRESH_MS);
    return () => clearInterval(id);
  }, [active, load]);

  if (!data) {
    return error ? <LoadError message={error} onRetry={() => void load()} /> : <SkeletonRows label="Loading the festival plan" />;
  }
  return data.plan ? <RunningPlan key={data.plan.id} actions={active ? actions : null} data={data} reload={load} askHolidays={justStarted} />
    : <StartPlan today={data.today} workerCount={data.workerCount} onStarted={async () => { setJustStarted(true); await load(); }} />;
}

function StartPlan({ today, workerCount, onStarted }: { today: string; workerCount: number; onStarted: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [closedFrom, setClosedFrom] = useState('');
  const [closedTo, setClosedTo] = useState('');
  const [askFrom, setAskFrom] = useState(today);
  const [needed, setNeeded] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = 'flex flex-col gap-1 text-[13px] text-[var(--muted)]';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await startFestivalPlan({ name, closedFrom, closedTo, askFrom, needed: Number(needed) });
      toast.success('Festival plan started');
      await onStarted();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
      <DataPanel title="Start a festival plan">
        <p className="fams-fp-about">The kiosk asks each worker when they leave and when they will be back. You see how many are coming each day.</p>
        <form onSubmit={submit} className="fams-fp-form">
          <label className={field}>
            Festival
            <input required maxLength={40} list="fams-festivals" className="fams-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Diwali" />
            <datalist id="fams-festivals">{FESTIVALS.map((f) => <option key={f} value={f} />)}</datalist>
          </label>
          <label className={field}>
            First closed day
            <input required type="date" min={nextDay(today)} className="fams-input" value={closedFrom} onChange={(e) => { setClosedFrom(e.target.value); if (closedTo < e.target.value) setClosedTo(e.target.value); }} />
          </label>
          <label className={field}>
            Last closed day
            <input required type="date" min={closedFrom || nextDay(today)} className="fams-input" value={closedTo} onChange={(e) => setClosedTo(e.target.value)} />
          </label>
          <label className={field}>
            Start asking on
            <input required type="date" min={today} max={closedFrom || undefined} className="fams-input" value={askFrom} onChange={(e) => setAskFrom(e.target.value)} />
          </label>
          <label className={field}>
            Workers you need each day
            <input required type="number" min="1" step="1" inputMode="numeric" className="fams-input" value={needed} onChange={(e) => setNeeded(e.target.value)} placeholder={`You have ${workerCount}`} />
          </label>
          {error && <p className="fams-fp-error" role="alert">{error}</p>}
          <button type="submit" disabled={busy} className="fams-btn fams-btn-primary">{busy ? 'Starting…' : 'Start asking'}</button>
        </form>
      </DataPanel>
  );
}

function RunningPlan({ actions, data, reload, askHolidays }: { actions: HTMLElement | null; data: Running; reload: () => Promise<void>; askHolidays: boolean }) {
  const { today, plan, days, workers } = data;
  const [needed, setNeeded] = useState(plan.needed);
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState<FestivalWorker | null>(null);
  const toAdd = data.holidaysToAdd ?? [];
  const [asking, setAsking] = useState(askHolidays && toAdd.length > 0);
  const total = workers.length;
  const after = today > plan.closedTo;

  // Save the number a moment after the last tap, not on every one
  useEffect(() => {
    if (needed === plan.needed) return;
    const id = setTimeout(() => setFestivalNeeded(plan.id, needed).then(reload).catch((err) => toast.error(message(err))), 600);
    return () => clearTimeout(id);
  }, [needed, plan.id, plan.needed, reload]);

  const on = (date: string) => count(workers, date, today, plan);
  const open = days.filter((d) => !d.closed).map((d) => d.date);
  const lowest = open.reduce((a, d) => (on(d).yes < on(a).yes ? d : a), open[0]);
  const day = picked && open.includes(picked) ? picked : lowest;
  const short = open.filter((d) => isShort(on(d), needed)).length;
  const waiting = workers.filter((w) => !w.answer && !(after && w.returned));
  const late = workers.filter((w) => isLate(w, today, plan));
  const away = day ? workers.filter((w) => expected(w, day, today, plan) === 'no') : [];
  const departments = [...new Set(away.map((w) => w.department))].sort();

  const setAnswer = async (w: FestivalWorker, answer: Partial<FestivalAnswer>) => {
    try {
      await setFestivalAnswer(plan.id, w.employeeCode, answer);
      toast.success(`Saved for ${w.name}`);
      await reload();
      return true;
    } catch (err) {
      toast.error(message(err));
      return false;
    }
  };
  const end = async () => {
    if (!confirm(`End the ${plan.name} plan? The kiosk stops asking and this screen is cleared.`)) return;
    try {
      await endFestivalPlan(plan.id);
      toast.success('Festival plan ended');
      await reload();
    } catch (err) {
      toast.error(message(err));
    }
  };

  // Until most have answered, the lowest day only says who was asked first
  const early = !after && waiting.length > total / 2;
  const shortText = short ? `${dayWord(short)} below the ${needed} you need.` : waiting.length ? `No day is sure to be below the ${needed} you need.` : `Every working day has the ${needed} you need.`;
  const waitingText = waiting.length ? `${waiting.length === 1 ? '1 worker has' : `${waiting.length} workers have`} not answered yet.` : 'Everyone has answered.';
  const headline = after
    ? late.length ? `${people(late.length)} late coming back` : 'Nobody is late coming back'
    : early ? `${total - waiting.length} of ${people(total)} have answered`
    : lowest ? `Fewest workers on ${fmt(lowest)}: ${on(lowest).yes} of ${total} sure to come` : 'No working days to plan';
  const closed = plan.closedFrom === plan.closedTo ? fmt(plan.closedFrom) : `${fmt(plan.closedFrom)} to ${fmt(plan.closedTo)}`;
  const barPx = (n: number) => (total ? Math.round((n / total) * CHART_PX) : 0);

  return (
    <>
      {actions && createPortal(<button type="button" className="fams-btn fams-btn-outline" onClick={end}>End plan</button>, actions)}
      <h2 className="fams-fp-name">{plan.name}</h2>
      <p className="fams-fp-when">Factory closed {closed}.{today < plan.askFrom ? ` The kiosk starts asking on ${fmt(plan.askFrom)}.` : ''}</p>
      {toAdd.length > 0 && (
        <div className="fams-alert fams-fp-holidays" role="status">
          <p>{toAdd.length === 1 ? '1 closed day is' : `${toAdd.length} closed days are`} not in your holidays yet.</p>
          <button type="button" className="fams-btn fams-btn-outline" onClick={() => setAsking(true)}>Add as holidays</button>
        </div>
      )}
      <section className="fams-card fams-fp-lead">
        <div>
          <h2>{headline}</h2>
          <p>{early ? 'The kiosk asks each worker after they check in.' : `${shortText} ${waitingText}`}</p>
        </div>
        <div className="fams-fp-need">
          <span id="fams-fp-need">Workers you need each day</span>
          <div role="group" aria-labelledby="fams-fp-need">
            <button type="button" aria-label="One fewer" disabled={needed <= 1} onClick={() => setNeeded((n) => n - 1)}><Minus aria-hidden="true" /></button>
            <output>{needed}</output>
            <button type="button" aria-label="One more" disabled={needed >= total} onClick={() => setNeeded((n) => n + 1)}><Plus aria-hidden="true" /></button>
          </div>
        </div>
      </section>

      {after && (
        <DataPanel title="Late coming back" className="mb-[18px]">
          {late.length === 0 ? (
            <p className="fams-fp-empty">Everyone who was due is back, or has given a new date.</p>
          ) : (
            <ul className="fams-fp-list">
              {late.map((w) => (
                <li key={w.employeeCode} className="is-late">
                  <div>
                    {w.name}
                    <small>{w.department} <b>{w.answer?.backDay ? `${dayWord(daysLate(w.answer.backDay, today))} late, said ${fmt(w.answer.backDay)}` : 'Gave no return date'}</b></small>
                  </div>
                  <div className="fams-fp-actions">
                    {w.phone ? <a className="fams-btn fams-btn-primary" href={`tel:${w.phone.replace(/[^+\d]/g, '')}`}><Phone className="w-4 h-4" aria-hidden="true" />Call</a> : <span className="fams-fp-nophone">No phone saved</span>}
                    <select className="fams-input" value="" aria-label={`New return date for ${w.name}`} onChange={(e) => void setAnswer(w, { going: true, backDay: e.target.value })}>
                      <option value="">New date</option>
                      {data.backDays.map((d) => <option key={d} value={d}>{fmt(d)}</option>)}
                    </select>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </DataPanel>
      )}

      <DataPanel
        className="mb-[18px]"
        title="Workers coming each day"
        action={(
          <span className="fams-fp-legend">
            <span><i className="is-ok" />Coming</span>
            <span><i className="is-low" />Below what you need</span>
            <span><i className="is-maybe" />Not answered</span>
          </span>
        )}
      >
        <div className="fams-fp-scroll" tabIndex={0} role="group" aria-label="Workers coming each day">
          <div className="fams-fp-chart">
            {days.map(({ date, closed: shut }) => {
              const label = <small>{at(date).toLocaleDateString('en-IN', { weekday: 'short' })}<br />{at(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</small>;
              if (shut) return <div key={date} className="fams-fp-day"><div className="fams-fp-bars">Closed</div>{label}</div>;
              const c = on(date);
              return (
                <button key={date} type="button" className="fams-fp-day" aria-pressed={date === day} onClick={() => setPicked(date)} aria-label={`${fmt(date)}: ${c.yes} coming, ${c.maybe} not answered, ${c.no} away`}>
                  <div className="fams-fp-bars">
                    {c.maybe > 0 && <i className="is-maybe" style={{ height: barPx(c.maybe) }} />}
                    {c.yes > 0 && <i className={isShort(c, needed) ? 'is-low' : 'is-ok'} style={{ height: Math.max(barPx(c.yes), 22) }}>{c.yes}</i>}
                  </div>
                  {label}
                </button>
              );
            })}
            <div className="fams-fp-line" style={{ bottom: `calc(var(--fp-labels) + ${barPx(needed)}px)` }}><span>Need {needed}</span></div>
          </div>
        </div>
      </DataPanel>

      <div className="fams-fp-two">
        {day && (
          <DataPanel title={`Away on ${fmt(day)} (${away.length})`}>
            {away.length === 0 ? (
              <p className="fams-fp-empty">Nobody has said they will be away.</p>
            ) : (
              <>
                <p className="fams-fp-depts">
                  {departments.map((d) => <span key={d}><b>{d}</b> {away.filter((w) => w.department === d).length} of {workers.filter((w) => w.department === d).length} away</span>)}
                </p>
                <WorkerRows workers={away} onChange={setEditing} note={(w) => (w.answer?.backDay ? `back ${fmt(w.answer.backDay)}` : 'no return date yet')} />
              </>
            )}
          </DataPanel>
        )}
        <DataPanel title={`Not answered yet (${waiting.length})`}>
          {waiting.length === 0 ? <p className="fams-fp-empty">Everyone has answered.</p> : <WorkerRows workers={waiting} onChange={setEditing} />}
        </DataPanel>
      </div>

      {asking && toAdd.length > 0 && <HolidaysDialog name={plan.name} dates={toAdd} onClose={() => setAsking(false)} onAdded={reload} />}
      {editing && <AnswerDialog worker={editing} data={data} onClose={() => setEditing(null)} onSave={(a) => setAnswer(editing, a)} />}
    </>
  );
}

function WorkerRows({ workers, note, onChange }: { workers: FestivalWorker[]; note?: (w: FestivalWorker) => string; onChange: (w: FestivalWorker) => void }) {
  return (
    <ul className="fams-fp-list">
      {workers.map((w) => (
        <li key={w.employeeCode}>
          <div>{w.name}<small>{w.department}{note ? `, ${note(w)}` : ''}</small></div>
          <button type="button" className="fams-btn fams-btn-outline" aria-label={`${w.answer ? 'Change' : 'Add'} answer for ${w.name}`} onClick={() => onChange(w)}>{w.answer ? 'Change' : 'Add answer'}</button>
        </li>
      ))}
    </ul>
  );
}

/** The closed days, offered as holidays so nobody has to enter them twice. Nothing is added without an answer. */
function HolidaysDialog({ name, dates, onClose, onAdded }: { name: string; dates: string[]; onClose: () => void; onAdded: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async (paid: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const { added } = await addHolidays({ dates, name, paid });
      toast.success(added ? `${dayWord(added)} added as ${paid ? 'paid' : 'unpaid'} holidays` : 'These days are already holidays');
      onClose();
      await onAdded();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={dates.length === 1 ? 'Add this day as a holiday?' : 'Add these days as holidays?'}
      onClose={onClose}
      footer={(
        <>
          <button type="button" disabled={busy} onClick={onClose} className="fams-btn fams-btn-outline">Not now</button>
          <button type="button" disabled={busy} onClick={() => void add(false)} className="fams-btn fams-btn-outline">Unpaid</button>
          <button type="button" disabled={busy} onClick={() => void add(true)} className="fams-btn fams-btn-primary">Paid</button>
        </>
      )}
    >
      <div className="fams-fp-ask">
        <ul>{dates.map((d) => <li key={d}>{fmt(d)}</li>)}</ul>
        <p><b>Paid:</b> every worker gets a day’s wage for {dates.length === 1 ? 'this day' : 'each of these days'}.</p>
        <p><b>Unpaid:</b> nobody is marked absent, and nobody is paid unless they work.</p>
        {error && <p className="fams-fp-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** For a worker who cannot use the kiosk, or who changes their plans by phone. */
function AnswerDialog({ worker, data, onClose, onSave }: { worker: FestivalWorker; data: Running; onClose: () => void; onSave: (a: Partial<FestivalAnswer>) => Promise<boolean> }) {
  const before = worker.answer;
  const [going, setGoing] = useState(before ? before.going : true);
  const lastDays = before?.lastDay && !data.lastDays.includes(before.lastDay) ? [before.lastDay, ...data.lastDays] : data.lastDays;
  const [lastDay, setLastDay] = useState(before?.lastDay ?? data.lastDays[data.lastDays.length - 1] ?? '');
  const [backDay, setBackDay] = useState(before?.backDay && data.backDays.includes(before.backDay) ? before.backDay : '');
  const [saving, setSaving] = useState(false);
  const field = 'flex flex-col gap-1 text-[13px] text-[var(--muted)]';

  const save = async () => {
    setSaving(true);
    if (await onSave(going ? { going, lastDay: lastDay || undefined, backDay: backDay || null } : { going })) onClose();
    else setSaving(false);
  };

  return (
    <Modal
      title={worker.name}
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} className="fams-btn fams-btn-outline">Cancel</button>
          <button type="button" onClick={save} disabled={saving} className="fams-btn fams-btn-primary">{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      <fieldset className="fams-fp-going">
        <legend>Going home for {data.plan.name}?</legend>
        <label><input type="radio" name="going" checked={going} onChange={() => setGoing(true)} /> Going</label>
        <label><input type="radio" name="going" checked={!going} onChange={() => setGoing(false)} /> Staying</label>
      </fieldset>
      {going && (
        <div className="fams-fp-dates">
          {lastDays.length > 0 && (
            <label className={field}>
              Last day at work
              <select className="fams-input" value={lastDay} onChange={(e) => setLastDay(e.target.value)}>
                {lastDays.map((d) => <option key={d} value={d}>{fmt(d)}</option>)}
              </select>
            </label>
          )}
          <label className={field}>
            Back at work
            <select className="fams-input" value={backDay} onChange={(e) => setBackDay(e.target.value)}>
              <option value="">Not sure yet</option>
              {data.backDays.map((d) => <option key={d} value={d}>{fmt(d)}</option>)}
            </select>
          </label>
        </div>
      )}
    </Modal>
  );
}
