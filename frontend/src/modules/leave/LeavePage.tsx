import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Lock, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { DataPanel, SkeletonRows } from '../../app/components/layout/PageShell';
import { useShownAgain } from '../../app/components/ui/TabPane';
import { FormField, FormInput, FormSelect, Modal } from '../../app/components/ui/FormField';
import { useAuth } from '../../app/hooks/useAuth';
import { getLeave, previewLeave, recordLeave, removeHoliday, removeLeave, saveHoliday, savePaidLeaveDays, type Holiday, type LeaveData, type LeaveDay, type LeaveInput, type LeavePreview } from '../../api/client';
import { dayCount, fmt, isClosed, leaveLabel, leaveRun, monthCells, NATIONAL, previewText, shiftMonth, weekday } from './calendar';
import { LoadError } from './LoadError';

const message = (err: unknown) => (err as Error)?.message || 'Something went wrong';
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const monthName = (m: string) => fmt(`${m}-01`, { month: 'long', year: 'numeric' });

/** The first tab. `actions` is the place on the page for its button. */
export function LeavePage({ active, actions }: { active: boolean; actions: HTMLElement | null }) {
  const { isAdmin } = useAuth();
  const [data, setData] = useState<LeaveData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [recording, setRecording] = useState<{ employeeCode?: string; date?: string } | null>(null);
  const [holiday, setHoliday] = useState<Partial<Holiday> | null>(null);
  const [removing, setRemoving] = useState<LeaveDay | null>(null);
  const asked = useRef(0);

  const load = useCallback(async (year?: string) => {
    // Only the newest answer counts when the year is changed quickly
    const mine = ++asked.current;
    try {
      const d = await getLeave(year);
      if (mine !== asked.current) return;
      setData(d);
      setError(null);
      setMonth((m) => m ?? d.today.slice(0, 7));
      setPicked((p) => p ?? d.today);
    } catch (err) {
      if (mine === asked.current) setError(message(err));
    }
  }, []);
  useEffect(() => void load(), [load]);
  // The festival tab may have added holidays
  useShownAgain(active, useCallback(() => void load(month?.slice(0, 4)), [load, month]));

  if (!data || !month || !picked) {
    return error ? <LoadError message={error} onRetry={() => void load()} /> : <SkeletonRows label="Loading leave" />;
  }

  const reload = () => load(month.slice(0, 4));
  const go = (by: number) => {
    const next = shiftMonth(month, by);
    setMonth(next);
    setPicked(data.today.startsWith(next) ? data.today : `${next}-01`);
    if (next.slice(0, 4) !== data.year) void load(next.slice(0, 4));
  };
  const ready = data.year === month.slice(0, 4);
  const holidayOn = (d: string) => data.holidays.find((h) => h.date === d);
  const leaveOn = (d: string) => data.leave.filter((l) => l.date === d);
  const missing = NATIONAL.map((n) => ({ date: `${data.year}-${n.on}`, name: n.name })).filter((n) => !holidayOn(n.date) && !isClosed(n.date, data.closed));

  return (
    <>
      {active && actions && createPortal(
        <button type="button" className="fams-btn fams-btn-primary" onClick={() => setRecording({})}><Plus className="w-4 h-4" aria-hidden="true" />Record leave</button>,
        actions,
      )}
      {error && <LoadError message={error} onRetry={() => void reload()} />}
      <div className="fams-lv-top">
        <DataPanel
          title={monthName(month)}
          action={(
            <span className="fams-lv-month">
              <button type="button" className="fams-icon-btn" aria-label="Previous month" onClick={() => go(-1)}><ChevronLeft aria-hidden="true" /></button>
              <button type="button" className="fams-icon-btn" aria-label="Next month" onClick={() => go(1)}><ChevronRight aria-hidden="true" /></button>
            </span>
          )}
        >
          <div className="fams-lv-cal" aria-busy={!ready}>
            {WEEK.map((d) => <span key={d}>{d}</span>)}
            {monthCells(month).map((d, i) => {
              if (!d) return <i key={`b${i}`} />;
              const h = holidayOn(d);
              const n = leaveOn(d).length;
              const off = data.weeklyOffDays.includes(weekday(d));
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={d === picked}
                  aria-label={[fmt(d, { weekday: 'long', day: 'numeric', month: 'long' }), h && `${h.name}, ${h.paid ? 'paid' : 'unpaid'} holiday`, off && 'weekly off', n > 0 && `${n} on leave`].filter(Boolean).join(', ')}
                  className={h ? (h.paid ? 'is-paid' : 'is-unpaid') : off ? 'is-off' : undefined}
                  data-today={d === data.today || undefined}
                  onClick={() => setPicked(d)}
                >
                  <b>{Number(d.slice(8))}</b>
                  {h && <small className="is-name">{h.name}</small>}
                  {n > 0 && <small className="is-count">{n}<span> on leave</span></small>}
                </button>
              );
            })}
          </div>
          <ul className="fams-lv-key">
            <li className="is-paid">Paid holiday</li>
            <li className="is-unpaid">Unpaid holiday</li>
            <li className="is-off">Weekly off</li>
          </ul>
        </DataPanel>

        <DayPanel
          date={picked}
          holiday={holidayOn(picked)}
          leave={leaveOn(picked)}
          off={data.weeklyOffDays.includes(weekday(picked))}
          closed={isClosed(picked, data.closed)}
          isAdmin={isAdmin}
          onRecord={() => setRecording({ date: picked })}
          onHoliday={setHoliday}
          onRemove={setRemoving}
        />
      </div>

      <div className="fams-lv-two">
        <DataPanel
          title={`Holidays in ${data.year}`}
          action={isAdmin && <button type="button" className="fams-btn fams-btn-outline" onClick={() => setHoliday({})}>Add holiday</button>}
        >
          {data.holidays.length === 0 ? <p className="fams-lv-empty">No holidays added yet.</p> : (
            <ul className="fams-lv-list">
              {data.holidays.map((h) => (
                <li key={h.date}>
                  <div>{h.name}<small>{fmt(h.date, { weekday: 'long', day: 'numeric', month: 'long' })}</small></div>
                  <span className={`fams-chip ${h.paid ? 'is-in' : 'is-out'}`}>{h.paid ? 'Paid' : 'Unpaid'}</span>
                  {isAdmin && (isClosed(h.date, data.closed)
                    ? <span className="fams-lv-closed"><Lock aria-hidden="true" />Pay closed</span>
                    : <button type="button" className="fams-btn fams-btn-outline" aria-label={`Change ${h.name}`} onClick={() => setHoliday(h)}>Change</button>)}
                </li>
              ))}
            </ul>
          )}
          {isAdmin && missing.length > 0 && (
            <p className="fams-lv-quick">
              Same date every year:
              {missing.map((n) => <button key={n.date} type="button" className="fams-btn fams-btn-outline" onClick={() => setHoliday(n)}>{n.name}</button>)}
            </p>
          )}
        </DataPanel>

        <DataPanel title={`Paid leave in ${data.year}`}>
          <Allowance days={data.allowance} canEdit={isAdmin} onSaved={reload} />
          {data.workers.length === 0 ? <p className="fams-lv-empty">Add workers first.</p> : (
            <div className="fams-lv-scroll" tabIndex={0} role="region" aria-label="Paid leave for each worker">
              <table className="fams-table">
                <thead><tr><th>Worker</th><th>Used</th><th>Left</th><th><span className="sr-only">Record leave</span></th></tr></thead>
                <tbody>
                  {data.workers.map((w) => (
                    <tr key={w.employeeCode}>
                      <td>{w.name}<small className="fams-lv-dept">{w.employeeCode}, {w.department}</small></td>
                      <td className="fams-mono">{w.used}</td>
                      <td className="fams-mono">{w.left}</td>
                      <td className="text-right"><button type="button" className="fams-btn fams-btn-outline" aria-label={`Record leave for ${w.name}`} onClick={() => setRecording({ employeeCode: w.employeeCode })}>Record</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DataPanel>
      </div>

      {recording && <RecordDialog data={data} start={recording} onClose={() => setRecording(null)} onSaved={reload} />}
      {holiday && <HolidayDialog year={data.year} saved={holiday} exists={data.holidays.some((h) => h.date === holiday.date)} onClose={() => setHoliday(null)} onSaved={reload} />}
      {removing && <RemoveDialog day={removing} run={leaveRun(removing, data).filter((l) => !isClosed(l.date, data.closed))} onClose={() => setRemoving(null)} onSaved={reload} />}
    </>
  );
}

function DayPanel({ date, holiday, leave, off, closed, isAdmin, onRecord, onHoliday, onRemove }: {
  date: string; holiday?: Holiday; leave: LeaveDay[]; off: boolean; closed: boolean; isAdmin: boolean;
  onRecord: () => void; onHoliday: (h: Partial<Holiday>) => void; onRemove: (l: LeaveDay) => void;
}) {
  return (
    <DataPanel title={fmt(date, { weekday: 'long', day: 'numeric', month: 'long' })}>
      <div className="fams-lv-day" aria-live="polite">
        {closed && <p className="fams-lv-closed"><Lock aria-hidden="true" />The pay for this day is closed.</p>}
        {holiday && (
          <p><b>{holiday.name}</b> {holiday.paid ? 'Paid holiday. Everyone gets a day’s wage, and more if they come to work.' : 'Unpaid holiday. Only those who work are paid.'}</p>
        )}
        {off && !holiday && <p>Weekly off. No leave is needed.</p>}
        {leave.length === 0 ? <p>Nobody is on leave.</p> : (
          <ul className="fams-lv-list">
            {leave.map((l) => (
              <li key={l.id}>
                <div>{l.name}<small>{holiday?.paid ? 'Paid as a holiday, so no leave is used' : leaveLabel(l)}{l.note && `. ${l.note}`}</small></div>
                {!closed && <button type="button" className="fams-btn fams-btn-outline" aria-label={`Remove leave for ${l.name}`} onClick={() => onRemove(l)}>Remove</button>}
              </li>
            ))}
          </ul>
        )}
        {!closed && (
          <div className="fams-lv-actions">
            {!off && !holiday?.paid && <button type="button" className="fams-btn fams-btn-outline" onClick={onRecord}>Record leave</button>}
            {isAdmin && <button type="button" className="fams-btn fams-btn-outline" onClick={() => onHoliday(holiday ?? { date })}>{holiday ? 'Change holiday' : 'Make it a holiday'}</button>}
          </div>
        )}
      </div>
    </DataPanel>
  );
}

function Allowance({ days, canEdit, onSaved }: { days: number; canEdit: boolean; onSaved: () => Promise<void> }) {
  const [value, setValue] = useState(String(days));
  const [busy, setBusy] = useState(false);
  useEffect(() => setValue(String(days)), [days]);
  if (!canEdit) return <p className="fams-lv-note">Each worker gets {dayCount(days)} of paid leave a year, from January to December.</p>;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await savePaidLeaveDays(Number(value));
      toast.success('Paid leave days saved');
      await onSaved();
    } catch (err) {
      toast.error(message(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="fams-lv-allow" onSubmit={save}>
      <label htmlFor="fams-lv-days">Paid leave days for each worker, January to December</label>
      <input id="fams-lv-days" className="fams-input" type="number" required min="0" max="366" step="0.5" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
      <button type="submit" className="fams-btn fams-btn-outline" disabled={busy || value === '' || Number(value) === days}>{busy ? 'Saving…' : 'Save'}</button>
      <small>Leave already recorded stays as it is.</small>
    </form>
  );
}

function RecordDialog({ data, start, onClose, onSaved }: { data: LeaveData; start: { employeeCode?: string; date?: string }; onClose: () => void; onSaved: () => Promise<void> }) {
  const [code, setCode] = useState(start.employeeCode ?? '');
  const [half, setHalf] = useState(false);
  const [from, setFrom] = useState(start.date ?? data.today);
  const [to, setTo] = useState(start.date ?? data.today);
  const [paid, setPaid] = useState(data.allowance > 0);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<LeavePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ready = !!code && !!from && (half || !!to);

  // The server says what would happen, so the promise on screen is the one that is kept
  useEffect(() => {
    setPreview(null);
    setError(null);
    if (!ready) return;
    let current = true;
    const id = setTimeout(() => {
      previewLeave({ employeeCode: code, from, to: half ? from : to, half, paid })
        .then((p) => current && setPreview(p))
        .catch((err) => current && setError(message(err)));
    }, 250);
    return () => { current = false; clearTimeout(id); };
  }, [ready, code, from, to, half, paid]);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (saving || !preview) return;
    setSaving(true);
    setError(null);
    try {
      const input: LeaveInput = { employeeCode: code, from, to: half ? from : to, half, paid, note };
      const done = await recordLeave(input);
      toast.success(previewText(done, paid));
      onClose();
      await onSaved();
    } catch (err) {
      setError(message(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Record leave"
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} className="fams-btn fams-btn-outline">Cancel</button>
          <button type="submit" form="fams-lv-form" disabled={saving || !preview} className="fams-btn fams-btn-primary">{saving ? 'Saving…' : 'Record leave'}</button>
        </>
      )}
    >
      <form id="fams-lv-form" onSubmit={save} className="fams-lv-form">
        <FormField label="Worker">
          <FormSelect required autoFocus aria-label="Worker" value={code} onChange={(e) => setCode(e.target.value)}>
            <option value="">Pick a worker</option>
            {data.workers.map((w) => <option key={w.employeeCode} value={w.employeeCode}>{w.name} ({w.employeeCode})</option>)}
          </FormSelect>
        </FormField>
        <fieldset>
          <legend>How long</legend>
          <label><input type="radio" name="half" checked={!half} onChange={() => setHalf(false)} /> Full days</label>
          <label><input type="radio" name="half" checked={half} onChange={() => setHalf(true)} /> Half a day</label>
        </fieldset>
        <div className="fams-lv-dates">
          <FormField label={half ? 'Day' : 'First day'}>
            <FormInput type="date" required aria-label={half ? 'Day' : 'First day'} value={from} onChange={(e) => { setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} />
          </FormField>
          {!half && (
            <FormField label="Last day">
              <FormInput type="date" required aria-label="Last day" min={from} value={to} onChange={(e) => setTo(e.target.value)} />
            </FormField>
          )}
        </div>
        <fieldset>
          <legend>Pay</legend>
          <label><input type="radio" name="paid" checked={paid} onChange={() => setPaid(true)} /> Paid leave</label>
          <label><input type="radio" name="paid" checked={!paid} onChange={() => setPaid(false)} /> Unpaid leave</label>
        </fieldset>
        <FormField label="Note (optional)">
          <FormInput aria-label="Note" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Fever" />
        </FormField>
        <p className={`fams-lv-preview${error ? ' is-error' : ''}`} role="status">{error ?? (preview ? previewText(preview, paid) : ready ? 'Checking…' : 'Pick a worker to see what this does to their pay.')}</p>
      </form>
    </Modal>
  );
}

function HolidayDialog({ year, saved, exists, onClose, onSaved }: { year: string; saved: Partial<Holiday>; exists: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const [date, setDate] = useState(saved.date ?? '');
  const [name, setName] = useState(saved.name ?? '');
  const [paid, setPaid] = useState(saved.paid ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      toast.success(done);
      onClose();
      await onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={exists ? 'Change holiday' : 'Add holiday'}
      onClose={onClose}
      footer={(
        <>
          {exists && <button type="button" disabled={busy} onClick={() => void run(() => removeHoliday(date), `${saved.name} removed`)} className="fams-btn fams-btn-outline fams-lv-remove">Remove holiday</button>}
          <button type="button" onClick={onClose} className="fams-btn fams-btn-outline">Cancel</button>
          <button type="submit" form="fams-lv-holiday" disabled={busy} className="fams-btn fams-btn-primary">{busy ? 'Saving…' : 'Save holiday'}</button>
        </>
      )}
    >
      <form id="fams-lv-holiday" className="fams-lv-form" onSubmit={(e) => { e.preventDefault(); void run(() => saveHoliday({ date, name, paid }), `${name.trim()} saved`); }}>
        <FormField label="Holiday">
          <FormInput required autoFocus={!saved.name} aria-label="Holiday" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="Diwali" />
        </FormField>
        <FormField label="Date">
          {/* A saved holiday keeps its date: moving one is removing it and adding another */}
          <FormInput type="date" required disabled={exists} aria-label="Date" value={date} min={date && !date.startsWith(year) ? undefined : `${year}-01-01`} onChange={(e) => setDate(e.target.value)} />
        </FormField>
        <fieldset>
          <legend>Pay</legend>
          <label><input type="radio" name="holiday-paid" checked={paid} onChange={() => setPaid(true)} /> Paid</label>
          <label><input type="radio" name="holiday-paid" checked={!paid} onChange={() => setPaid(false)} /> Unpaid</label>
        </fieldset>
        <p className={`fams-lv-preview${error ? ' is-error' : ''}`} role="status">
          {error ?? (paid ? 'Every worker gets a day’s wage, even if they were absent the day before or after. Those who come to work get the holiday rate from Settings.' : 'Nobody is marked absent. Only those who come to work are paid.')}
        </p>
      </form>
    </Modal>
  );
}

function RemoveDialog({ day, run, onClose, onSaved }: { day: LeaveDay; run: LeaveDay[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async (days: LeaveDay[]) => {
    setBusy(true);
    setError(null);
    try {
      await removeLeave(days.map((d) => d.id));
      toast.success(`Leave removed for ${day.name}`);
      onClose();
      await onSaved();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Remove leave for ${day.name}?`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} className="fams-btn fams-btn-outline">Keep it</button>
          {run.length > 1 && <button type="button" disabled={busy} onClick={() => void remove(run)} className="fams-btn fams-btn-outline">Remove all {run.length} days</button>}
          <button type="button" disabled={busy} onClick={() => void remove([day])} className="fams-btn fams-btn-primary">{run.length > 1 ? `Remove ${fmt(day.date, { day: 'numeric', month: 'short' })}` : 'Remove leave'}</button>
        </>
      )}
    >
      <p className="text-[14px]">
        {run.length > 1 ? `This is part of ${dayCount(run.length)} of leave, from ${fmt(run[0].date)} to ${fmt(run[run.length - 1].date)}.` : `${fmt(day.date)}. ${leaveLabel(day)}.`} Paid days go back to their balance, and the change is written in the audit log.
      </p>
      {error && <p className="fams-lv-preview is-error" role="alert">{error}</p>}
    </Modal>
  );
}
