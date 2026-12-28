import { useState } from 'react';
import { toast } from 'sonner';
import { saveWorkerCheck, type IdType, type Worker, type WorkerCheck } from '../../api/client';
import { FormInput, FormSelect, Modal } from '../../app/components/ui/FormField';
import { ID_TYPES, mayScan, today } from './rules';
import './workerChecks.css';

type Props = {
  worker: Pick<Worker, 'employeeCode' | 'name' | 'check'>;
  /** The face scan comes next, so consent and age are needed */
  thenScan?: boolean;
  onSaved: (check: WorkerCheck) => void;
  onClose: () => void;
};

/** Consent, 18 or older, and the ID card: asked before a face is saved, or recorded later. */
export function WorkerCheckForm({ worker, thenScan = false, onSaved, onClose }: Props) {
  const saved = worker.check;
  const hadConsent = mayScan(worker);
  const [agreed, setAgreed] = useState(hadConsent);
  const [agreedOn, setAgreedOn] = useState(saved?.agreedOn ?? today());
  const [adult, setAdult] = useState(!!saved?.adult);
  const [idType, setIdType] = useState<IdType | ''>(saved?.idType ?? '');
  const [matches, setMatches] = useState(!!saved?.idType);
  const [busy, setBusy] = useState(false);

  const consentChanged = agreed && (!hadConsent || agreedOn !== saved?.agreedOn);
  const idChanged = !!idType && idType !== saved?.idType;
  const changed = consentChanged || idChanged || (adult && !saved?.adult);
  const ready = changed && !(agreed && (!adult || !agreedOn)) && !(idChanged && !matches) && !(thenScan && !agreed);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      onSaved(await saveWorkerCheck(worker.employeeCode, {
        ...(adult && { adult: true as const }),
        ...(consentChanged && { agreedOn }),
        ...(idChanged && { idType: idType as IdType, idMatches: true as const }),
      }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Not saved. Try again.');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={thenScan ? 'Before the face scan' : 'Consent and ID'}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="fams-btn fams-btn-outline">Cancel</button>
          <button type="submit" form="worker-check" disabled={!ready || busy} className="fams-btn fams-btn-primary">
            {busy ? 'Saving…' : thenScan ? 'Save and scan face' : 'Save'}
          </button>
        </>
      }
    >
      <form id="worker-check" onSubmit={save} className="fams-checks">
        <div className="fams-checks-tell">
          <b>Tell {worker.name} first</b>
          <p>FAMS will save their face and a photo, only to record attendance and pay. They can say no and use another way to mark attendance. They can change their mind later.</p>
        </div>

        <label className="fams-checks-tick">
          <input type="checkbox" checked={agreed} disabled={hadConsent} onChange={(e) => setAgreed(e.target.checked)} />
          <span>{worker.name} agreed to face scanning</span>
        </label>
        {agreed && (
          <label className="fams-checks-under">
            <span>Date they agreed</span>
            <FormInput type="date" required min="2020-01-01" max={today()} value={agreedOn} onChange={(e) => setAgreedOn(e.target.value)} />
          </label>
        )}
        <label className="fams-checks-tick">
          <input type="checkbox" checked={adult} disabled={!!saved?.adult} onChange={(e) => setAdult(e.target.checked)} />
          <span>{worker.name} is 18 or older</span>
        </label>

        <div className="fams-checks-id">
          <label className="fams-field-label" htmlFor="worker-id-type">ID card you looked at</label>
          <FormSelect id="worker-id-type" value={idType} onChange={(e) => { setIdType(e.target.value as IdType | ''); setMatches(!!saved?.idType && e.target.value === saved.idType); }}>
            <option value="" disabled={!!saved?.idType}>Not checked yet</option>
            {Object.entries(ID_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </FormSelect>
          <p className="fams-field-hint">The worker chooses which ID to show. FAMS never saves the number or a photo of the card.</p>
          {idType && (
            <label className="fams-checks-tick">
              <input type="checkbox" checked={matches} disabled={!idChanged} onChange={(e) => setMatches(e.target.checked)} />
              <span>The name and photo match {worker.name}</span>
            </label>
          )}
        </div>
      </form>
    </Modal>
  );
}
