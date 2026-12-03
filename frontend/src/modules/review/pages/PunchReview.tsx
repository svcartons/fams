import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { PageShell, DataPanel, EmptyState, ErrorState } from '../../../app/components/layout/PageShell';
import { FormField, FormTextarea, Modal } from '../../../app/components/ui/FormField';
import {
  acceptPunch,
  getReferencePhoto,
  getReviewQueue,
  getSnapshot,
  rejectPunch,
  type ReviewPending,
  type ReviewRefused,
} from '../api';
import { REVIEW_CHANGED } from '../useReviewCount';

const REASONS: Record<string, string> = {
  retried: 'Passed after retries',
  borderline: 'Borderline face match',
  liveness_off: 'Live check off',
  no_checkout: 'Forgot to check out',
  long_shift: 'Shift over 16 hours',
  long_lunch: 'Lunch over 2 hours',
  second_lunch: 'Second lunch',
  out_of_order: 'Arrived out of order',
  old_time: 'Old punch time, check the tablet clock',
  unclear_checkout: 'Check-out close to the next shift',
};

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function Photo({ label, load, missing }: { label: string; load: (() => Promise<string | null>) | null; missing: string }) {
  const [image, setImage] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    if (!load) setImage(null);
    else load().then((i) => active && setImage(i)).catch(() => active && setImage(null));
    return () => {
      active = false;
    };
    // The loader is tied to the card, which is keyed by punch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <figure className="flex-1 min-w-0">
      <div className="aspect-[4/3] rounded-md bg-[var(--gray-200)] overflow-hidden flex items-center justify-center">
        {image ? (
          <img src={image} alt={label} className="w-full h-full object-cover" />
        ) : (
          <span className="text-[12px] text-[var(--muted)] px-2 text-center">{image === undefined ? 'Loading…' : missing}</span>
        )}
      </div>
      <figcaption className="text-[11px] text-[var(--muted)] mt-1">{label}</figcaption>
    </figure>
  );
}

function PendingCard({ punch, busy, onAccept, onReject }: {
  punch: ReviewPending;
  busy: boolean;
  onAccept(): void;
  onReject(): void;
}) {
  return (
    <article className="fams-card p-4 flex flex-col gap-3">
      <div className="flex gap-3">
        <Photo
          label="Punch photo"
          load={punch.snapshotId ? () => getSnapshot(punch.snapshotId!).then((r) => r.image) : null}
          missing="No photo"
        />
        <Photo label="Enrolled photo" load={() => getReferencePhoto(punch.workerId).then((r) => r.image)} missing="No reference photo" />
      </div>
      <div>
        <p className="text-[14px] font-semibold text-[var(--text)]">
          {punch.workerName} <span className="text-[var(--muted)] font-normal">{punch.employeeCode}</span>
        </p>
        <p className="text-[12px] text-[var(--muted)]">
          {punch.eventType.replace('-', ' ')} · {when(punch.timestamp)}
          {punch.device ? ` · ${punch.device}` : ''}
        </p>
        <p className="text-[12px] text-[var(--warning)] font-medium mt-1">{punch.reasons.map((r) => REASONS[r] ?? r).join(' · ')}</p>
        {punch.reasons.includes('unclear_checkout') && (
          <p className="text-[12px] text-[var(--muted)] mt-1">
            If this was really the next day's arrival, set both days' hours in the salary calculator, then accept.
          </p>
        )}
        {punch.reasons.includes('no_checkout') && (
          <p className="text-[12px] text-[var(--muted)] mt-1">
            Add the check-out under Manual corrections; this clears the flag. Reject deletes the check-in.
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <button type="button" className="fams-btn fams-btn-primary flex-1" disabled={busy} onClick={onAccept}>
          <Check className="w-4 h-4" /> Accept
        </button>
        <button type="button" className="fams-btn fams-btn-ghost flex-1 text-[var(--danger)]" disabled={busy} onClick={onReject}>
          <X className="w-4 h-4" /> Reject
        </button>
      </div>
    </article>
  );
}

export function PunchReview() {
  const [pending, setPending] = useState<ReviewPending[]>([]);
  const [refused, setRefused] = useState<ReviewRefused[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ReviewPending | null>(null);
  const [reason, setReason] = useState('');
  const [viewing, setViewing] = useState<ReviewRefused | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const queue = await getReviewQueue();
      setPending(queue.pending);
      setRefused(queue.refused);
      setError(null);
    } catch (err: any) {
      setError(err.message ?? 'Failed to load punches');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (punch: ReviewPending, action: () => Promise<unknown>, done: string) => {
    setBusy(punch.eventId);
    try {
      await action();
      toast.success(done);
      setRejecting(null);
    } catch (err: any) {
      toast.error(err.message ?? 'Could not save the decision');
    } finally {
      setBusy(null);
      window.dispatchEvent(new Event(REVIEW_CHANGED));
      await load();
    }
  };

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  return (
    <PageShell
      title="Punch review"
      description="Flagged punches already count. Accept them, or reject to remove the punch and keep its photo."
      actions={
        <button type="button" className="fams-btn fams-btn-ghost" onClick={() => void load()}>
          <RefreshCw className="w-4 h-4" /> Refresh
        </button>
      }
    >
      {loading && pending.length === 0 ? (
        <p className="text-[13px] text-[var(--muted)]">Loading…</p>
      ) : pending.length === 0 ? (
        <EmptyState title="Nothing to review" description="Punches that look doubtful will appear here." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {pending.map((p) => (
            <PendingCard
              key={p.eventId}
              punch={p}
              busy={busy === p.eventId}
              onAccept={() => void decide(p, () => acceptPunch(p.eventId), 'Punch accepted')}
              onReject={() => {
                setReason('');
                setRejecting(p);
              }}
            />
          ))}
        </div>
      )}

      {refused.length > 0 && (
        <DataPanel title="Refused punches (7 days)" className="mt-6">
          <ul className="divide-y divide-[var(--border)]">
            {refused.map((r) => (
              <li key={r.snapshotId} className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
                <span>
                  <span className="font-medium text-[var(--text)]">{r.workerName ?? 'Unknown worker'}</span>{' '}
                  <span className="text-[var(--muted)]">
                    {r.employeeCode} · {when(r.takenAt)}
                  </span>
                </span>
                <button type="button" className="fams-btn fams-btn-ghost" onClick={() => setViewing(r)}>
                  View photo
                </button>
              </li>
            ))}
          </ul>
        </DataPanel>
      )}

      {rejecting && (
        <Modal
          title={`Reject punch — ${rejecting.workerName}`}
          onClose={() => setRejecting(null)}
          footer={
            <>
              <button type="button" className="fams-btn fams-btn-ghost" onClick={() => setRejecting(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="fams-btn fams-btn-primary"
                disabled={!reason.trim() || busy === rejecting.eventId}
                onClick={() => void decide(rejecting, () => rejectPunch(rejecting.eventId, reason.trim()), 'Punch rejected')}
              >
                Reject punch
              </button>
            </>
          }
        >
          <p className="text-[13px] text-[var(--muted)] mb-3">
            This removes the {when(rejecting.timestamp)} punch from attendance. If the day then looks unbalanced, fix it under Corrections.
          </p>
          <FormField label="Reason">
            <FormTextarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} />
          </FormField>
        </Modal>
      )}

      {viewing && (
        <Modal title={`Refused punch — ${viewing.workerName ?? 'Unknown worker'}`} onClose={() => setViewing(null)}>
          <Photo
            key={viewing.snapshotId}
            label={when(viewing.takenAt)}
            load={() => getSnapshot(viewing.snapshotId).then((r) => r.image)}
            missing="No photo"
          />
        </Modal>
      )}
    </PageShell>
  );
}
