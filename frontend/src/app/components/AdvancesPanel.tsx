import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { addAdvance, getAdvances, removeAdvance, type Advance } from '../../api/client';
import { AnswerRecord, answeredAt } from '../../modules/advances/AnswerRecord';
import { totalCut, totalOwed } from '../../modules/advances/agree';
import { DataPanel } from './layout/PageShell';

// Brings the face models with it, so it loads only when asked for
const AgreeByFace = lazy(() => import('../../modules/advances/AgreeByFace').then((m) => ({ default: m.AgreeByFace })));

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const shortDate = (d: string) =>
  new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export function AdvancesPanel({
  workers,
  sym,
  isAdmin,
  refreshKey,
  onChange,
}: {
  workers: { employeeCode: string; name: string }[];
  sym: string;
  isAdmin: boolean;
  /** changes when a month is finalized or unlocked, which moves balances */
  refreshKey: string;
  onChange: () => void;
}) {
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [employeeCode, setEmployeeCode] = useState('');
  const [amount, setAmount] = useState('');
  const [monthly, setMonthly] = useState('');
  const [mode, setMode] = useState<'monthly' | 'once'>('monthly');
  const [takeFrom, setTakeFrom] = useState<'salary' | 'ot'>('salary');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Advance | null>(null);
  const [viewing, setViewing] = useState<Advance | null>(null);

  const money = (n: number) => `${sym}${n.toLocaleString('en-IN')}`;
  const load = () => getAdvances().then(setAdvances).catch((err) => toast.error(err.message));

  useEffect(() => {
    load();
  }, [refreshKey]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await addAdvance({
        employeeCode,
        amount: Number(amount),
        monthlyDeduction: mode === 'once' ? null : Number(monthly),
        takeFrom,
        date,
        note,
      });
      toast.success('Advance added. You can now ask the worker to agree.');
      setEmployeeCode('');
      setAmount('');
      setMonthly('');
      setNote('');
      await load();
      onChange();
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to add the advance');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (a: Advance) => {
    if (!confirm(`Remove the ${money(a.amount)} advance to ${a.name}?`)) return;
    try {
      await removeAdvance(a.id);
      toast.success('Advance removed');
      await load();
      onChange();
    } catch (err: any) {
      toast.error(err.message ?? 'Failed to remove the advance');
    }
  };

  const field = 'flex flex-col gap-1 text-xs text-[var(--muted)]';

  return (
    <DataPanel title="Advances" className="mt-4">
      {isAdmin && (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 p-4 border-b border-[var(--border)] fams-no-print">
          <label className={field}>
            Worker
            <select required className="fams-input w-48" value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)}>
              <option value="">Choose…</option>
              {workers.map((w) => (
                <option key={w.employeeCode} value={w.employeeCode}>
                  {w.name} ({w.employeeCode})
                </option>
              ))}
            </select>
          </label>
          <label className={field}>
            Advance ({sym})
            <input required type="number" min="1" step="0.01" className="fams-input w-28" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label className={field}>
            Take back
            <select className="fams-input w-40" value={mode} onChange={(e) => setMode(e.target.value as 'monthly' | 'once')}>
              <option value="monthly">Per month</option>
              <option value="once">All at once</option>
            </select>
          </label>
          {mode === 'monthly' && (
            <label className={field}>
              Amount per month ({sym})
              <input required type="number" min="1" step="0.01" className="fams-input w-32" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
            </label>
          )}
          <label className={field}>
            From
            <select className="fams-input w-40" value={takeFrom} onChange={(e) => setTakeFrom(e.target.value as 'salary' | 'ot')}>
              <option value="salary">Normal salary</option>
              <option value="ot">OT pay</option>
            </select>
          </label>
          <label className={field}>
            Date given
            <input required type="date" className="fams-input w-40" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className={field}>
            Note
            <input type="text" maxLength={200} placeholder="Optional" className="fams-input w-48" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="submit" disabled={busy} className="fams-btn fams-btn-primary">
            {busy ? 'Adding…' : 'Add advance'}
          </button>
        </form>
      )}
      {advances.length === 0 ? (
        <p className="px-4 py-6 text-center text-[var(--muted)] text-[13px]">No advances yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="fams-table">
            <thead>
              <tr>
                <th>Worker</th>
                <th>Worker&rsquo;s answer</th>
                <th>Date given</th>
                <th>Advance</th>
                <th>Per month</th>
                <th>From</th>
                <th>Taken back</th>
                <th>Still owed</th>
                {isAdmin && <th className="fams-no-print" />}
              </tr>
            </thead>
            <tbody>
              {advances.map((a) => (
                <tr key={a.id}>
                  <td>
                    {a.name}
                    {a.note && <span className="block text-[11px] text-[var(--muted)]">{a.note}</span>}
                  </td>
                  <td>
                    {a.answer ? (
                      <span className={a.answer.agreed ? 'text-[#047857]' : 'text-[var(--danger)] font-medium'}>
                        {a.answer.agreed ? 'Agreed' : 'Said this is wrong'}
                        <span className="block text-[11px] text-[var(--muted)] font-normal">{answeredAt(a.answer.at)}</span>
                      </span>
                    ) : (
                      <span className="text-[var(--muted)]">Not asked yet</span>
                    )}
                    {isAdmin && (
                      <span className="flex flex-wrap gap-2 mt-1 fams-no-print">
                        {a.answer && (
                          <button type="button" onClick={() => setViewing(a)} className="fams-btn fams-btn-outline">
                            See record
                          </button>
                        )}
                        {!a.answer?.agreed && a.owed > 0 && (
                          <button type="button" onClick={() => setAsking(a)} className="fams-btn fams-btn-outline">
                            {a.answer ? 'Ask again' : 'Agree by face'}
                          </button>
                        )}
                      </span>
                    )}
                  </td>
                  <td>{shortDate(a.date)}</td>
                  <td className="fams-mono">{money(a.amount)}</td>
                  <td className="fams-mono">{a.monthlyDeduction ? money(a.monthlyDeduction) : 'All at once'}</td>
                  <td>{a.takeFrom === 'ot' ? 'OT pay' : 'Normal salary'}</td>
                  <td className="fams-mono">{money(a.repaid)}</td>
                  <td className="font-medium fams-mono">{money(a.owed)}</td>
                  {isAdmin && (
                    <td className="fams-no-print">
                      {a.repaid === 0 && (
                        <button type="button" onClick={() => remove(a)} className="fams-btn fams-btn-outline">
                          Remove
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {asking && (
        <Suspense fallback={null}>
          <AgreeByFace
            advance={asking}
            owed={totalOwed(advances, asking.employeeCode)}
            cut={totalCut(advances, asking.employeeCode)}
            sym={sym}
            onClose={(answered) => {
              setAsking(null);
              if (answered) void load();
            }}
          />
        </Suspense>
      )}
      {viewing && <AnswerRecord advance={viewing} sym={sym} onClose={() => setViewing(null)} />}
    </DataPanel>
  );
}
