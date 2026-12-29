/** Bonus and deductions for one worker's month, inside the opened row on the Salary page. */
import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { addPayItem, removePayItem, type PayItem, type PayItemKind } from '../../api/client';
import { paidFor } from './text';
import './payItems.css';

const money = (n: number, sym: string) => `${sym}${n.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const newId = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

export function PayItems({ employeeCode, name, month, items, sym, canEdit, onChanged }: {
  employeeCode: string; name: string; month: string; items: PayItem[]; sym: string; canEdit: boolean; onChanged: () => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<PayItemKind>('bonus');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  // Kept until it is saved, so sending the same entry again cannot save it twice
  const [id, setId] = useState(newId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!canEdit && items.length === 0) return null;

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await addPayItem({ id, employeeCode, month, kind, amount: Number(amount), reason });
      toast.success(kind === 'bonus' ? 'Bonus added' : 'Deduction added');
      setAmount('');
      setReason('');
      setId(newId());
      setAdding(false);
      await onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (item: PayItem) => {
    if (!confirm(`Remove the ${item.kind} of ${money(item.amount, sym)} (${item.reason}) from ${name}?`)) return;
    setBusy(true);
    try {
      await removePayItem(item.id);
      toast.success(item.kind === 'bonus' ? 'Bonus removed' : 'Deduction removed');
      await onChanged();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="pi" aria-label={`Bonus and deductions for ${name}`}>
      <h3>Bonus and deductions</h3>
      {items.length > 0 && (
        <ul>
          {items.map((i) => (
            <li key={i.id}>
              <span>{i.kind === 'bonus' ? 'Bonus' : 'Deduction'}<small>{i.reason}</small></span>
              <b data-kind={i.kind}>{i.kind === 'bonus' ? '+' : '−'}{money(i.amount, sym)}</b>
              {canEdit && <button type="button" className="fams-row-action is-danger" disabled={busy} onClick={() => void remove(i)} aria-label={`Remove ${i.kind}, ${i.reason}`} title="Remove"><X size={15} aria-hidden="true" /></button>}
            </li>
          ))}
        </ul>
      )}
      {canEdit && !adding && <button type="button" className="fams-btn fams-btn-outline" onClick={() => setAdding(true)}><Plus size={15} aria-hidden="true" />Add bonus or deduction</button>}
      {canEdit && adding && (
        <form onSubmit={save}>
          <div className="pi-kind" role="group" aria-label="Bonus or deduction" data-kind={kind}>
            <button type="button" aria-pressed={kind === 'bonus'} onClick={() => setKind('bonus')}>Bonus</button>
            <button type="button" aria-pressed={kind === 'deduction'} onClick={() => setKind('deduction')}>Deduction</button>
          </div>
          <label>Amount ({sym})<input className="fams-input" type="number" inputMode="decimal" min="0.01" step="0.01" required autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label className="pi-reason">What for<input className="fams-input" required maxLength={40} list={`pi-${kind}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={paidFor[kind][0]} /></label>
          <datalist id={`pi-${kind}`}>{paidFor[kind].map((r) => <option key={r} value={r} />)}</datalist>
          <div className="pi-act">
            <button type="submit" className="fams-btn fams-btn-primary" disabled={busy}>{busy ? 'Saving…' : kind === 'bonus' ? 'Add bonus' : 'Add deduction'}</button>
            <button type="button" className="fams-btn fams-btn-outline" disabled={busy} onClick={() => { setAdding(false); setError(''); }}>Cancel</button>
          </div>
          <p>{kind === 'bonus' ? 'Added in full: no tax, and no advance is taken from it. ' : 'Taken after tax. It cannot be more than what is left to pay. '}“What for” is printed on the payslip.</p>
          {error && <p role="alert" className="pi-error">{error}</p>}
        </form>
      )}
    </section>
  );
}
