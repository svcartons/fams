import type { Worker } from '../../api/client';
import { ID_TYPES, mayScan, needs, shortDate, type Need } from './rules';
import './workerChecks.css';

/** Consent and ID in a worker's details. */
export function CheckRecord({ worker, onRecord }: { worker: Worker; onRecord?: () => void }) {
  const c = worker.check;
  return (
    <div className="fams-checks-record">
      <div>
        <p className="fams-checks-name">Face scanning</p>
        <p>{mayScan(worker) ? `Agreed on ${shortDate(c!.agreedOn!)}. 18 or older.` : 'Consent not recorded'}</p>
      </div>
      <div>
        <p className="fams-checks-name">ID card</p>
        <p>{c?.idType && c.idCheckedAt ? `${ID_TYPES[c.idType]} checked by ${c.idCheckedBy} on ${shortDate(c.idCheckedAt)}` : 'Not checked'}</p>
      </div>
      {onRecord && (
        <button type="button" className="fams-btn fams-btn-outline" onClick={onRecord}>
          {mayScan(worker) && c?.idCheckedAt ? 'Change' : 'Record'}
        </button>
      )}
    </div>
  );
}

const count = (n: number) => `${n} ${n === 1 ? 'worker' : 'workers'}`;

/** Who still has something to record. Pressing one shows only those workers. */
export function CheckReminder({ workers, showing, onShow }: { workers: Worker[]; showing: Need | null; onShow: (need: Need | null) => void }) {
  const consent = workers.filter((w) => needs(w, 'consent')).length;
  const id = workers.filter((w) => needs(w, 'id')).length;
  if (!consent && !id && !showing) return null;
  const chip = (need: Need, text: string) => (
    <button type="button" aria-pressed={showing === need} onClick={() => onShow(showing === need ? null : need)}>{text}</button>
  );
  return (
    <div className="fams-checks-reminder" role="group" aria-label="Checks still to record">
      {(consent > 0 || showing === 'consent') && chip('consent', `${count(consent)} with a face but no consent recorded`)}
      {(id > 0 || showing === 'id') && chip('id', `${count(id)} with no ID check`)}
      {showing && <button type="button" className="is-clear" onClick={() => onShow(null)}>Show everyone</button>}
    </div>
  );
}
