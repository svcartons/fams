import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { markWorkersPresent, type DailyRecord } from '../../api/client';
import { FormField, FormInput, Modal } from './ui/FormField';

/** Workers who can be marked present: active, no punches and no hours set for the day. */
export function markable(records: DailyRecord[]): DailyRecord[] {
  return records.filter(r => r.isActive && r.status === 'absent' && r.off !== 'leave' && r.overrideHours == null);
}

/**
 * Marks absent workers present for a full shift on one day, for when the kiosk could not be used
 * (power cut, broken camera). Pay counts each as their shift's hours with no overtime.
 */
export function MarkPresentDialog({
  date,
  records,
  onClose,
  onDone,
}: {
  date: string;
  records: DailyRecord[];
  onClose: () => void;
  onDone: () => void;
}) {
  const candidates = useMemo(() => markable(records), [records]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(candidates.map(r => r.employeeCode)));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (code: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(code)) next.delete(code); else next.add(code);
    return next;
  });
  const allPicked = candidates.length > 0 && picked.size === candidates.length;

  const save = async () => {
    if (!reason.trim()) { setError('Give a reason, for example "Power cut, kiosk off"'); return; }
    if (picked.size === 0) { setError('Pick at least one worker'); return; }
    setSaving(true);
    setError(null);
    try {
      const result = await markWorkersPresent({ date, employeeCodes: [...picked], reason: reason.trim() });
      toast.success(`Marked ${result.marked} worker${result.marked === 1 ? '' : 's'} present for ${date}`);
      onDone();
    } catch (err: any) {
      setError(err?.message ?? 'Could not mark workers present');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={`Mark present for ${date}`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={onClose} className="fams-btn fams-btn-outline">Cancel</button>
          <button type="button" onClick={save} disabled={saving || picked.size === 0} className="fams-btn fams-btn-primary">
            {saving ? 'Saving…' : `Mark ${picked.size} present`}
          </button>
        </>
      )}
    >
      <p className="text-[13px] text-[var(--muted)] mb-3">
        For days the kiosk could not be used. Each worker is paid their full shift with no overtime.
        You can change a day later in Salary.
      </p>
      {candidates.length === 0 ? (
        <p className="text-[13px]">Every active worker already has punches or hours for this day.</p>
      ) : (
        <>
          <label className="flex items-center gap-2 text-[13px] font-medium mb-2">
            <input
              type="checkbox"
              checked={allPicked}
              onChange={() => setPicked(allPicked ? new Set() : new Set(candidates.map(r => r.employeeCode)))}
            />
            All absent workers ({candidates.length})
          </label>
          <div className="max-h-64 overflow-y-auto border border-[var(--border)] rounded-lg mb-3">
            {candidates.map(r => (
              <label key={r.employeeCode} className="flex items-center gap-2 px-3 py-2 text-[13px] border-b border-[var(--border)] last:border-b-0">
                <input type="checkbox" checked={picked.has(r.employeeCode)} onChange={() => toggle(r.employeeCode)} />
                <span>{r.name}</span>
                <span className="text-[var(--muted)]">{r.employeeCode} · {r.department}</span>
              </label>
            ))}
          </div>
        </>
      )}
      <FormField label="Reason" required error={error ?? undefined}>
        <FormInput
          value={reason}
          maxLength={200}
          placeholder="Power cut, kiosk off"
          onChange={e => setReason(e.target.value)}
        />
      </FormField>
    </Modal>
  );
}
