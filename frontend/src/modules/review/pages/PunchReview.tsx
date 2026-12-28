import { useCallback, useEffect, useState } from 'react';
import { Check, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { Link } from 'react-router';
import { useAuth } from '../../../app/hooks/useAuth';
import { PageShell, DataPanel, EmptyState, ErrorState } from '../../../app/components/layout/PageShell';
import { FormField, FormInput, FormTextarea, Modal } from '../../../app/components/ui/FormField';
import {
  acceptPunch,
  getReferencePhoto,
  getReviewQueue,
  getSnapshot,
  rejectPunch,
  submitCorrection,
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
  month_closed: 'Arrived after payroll was finalized',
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

/** A stored time as the value of a date-and-time field, in this device's time. */
const toField = (iso: string) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export function PendingCard({ punch, busy, canApply, error: cardError, onAccept, onReject, onCheckout }: {
  punch: ReviewPending;
  busy: boolean;
  canApply: boolean;
  error: string | null;
  onAccept(): void;
  onReject(): void;
  onCheckout(leftAt: string): void;
}) {
  const [leftAt, setLeftAt] = useState(() => (punch.shiftEndsAt ? toField(punch.shiftEndsAt) : ''));
  const missing = punch.missingCheckout;
  const waiting = missing && punch.checkoutPending && !punch.monthClosed;
  const needsTime = missing && !punch.checkoutPending && !punch.monthClosed;
  // Reasons Accept can settle while the check-out is still missing
  const otherReasons = punch.reasons.some((r) => r !== 'no_checkout' && r !== 'liveness_off');
  const canReject = !punch.monthClosed || (!missing && punch.reasons.includes('month_closed'));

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
        {punch.monthClosed && <p className="text-[12px] text-[var(--muted)] mt-1">Payroll for this period is finalized. Accepting this punch does not add pay. To change pay, contact the owner.</p>}
        {missing && punch.monthClosed && <p className="text-[12px] text-[var(--muted)] mt-1">This missing check-out can be settled by accepting the card.</p>}
        {punch.reasons.includes('unclear_checkout') && (
          <p className="text-[12px] text-[var(--muted)] mt-1">
            If this was really the next day's arrival, set both days' hours in the salary calculator, then accept.
          </p>
        )}
        {waiting && (
          <p className="text-[12px] text-[var(--muted)] mt-1">
            Check-out waiting for approval.{' '}
            {canApply && (
              <Link to="/corrections" className="underline">
                Open corrections
              </Link>
            )}
          </p>
        )}
      </div>
      {needsTime && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onCheckout(leftAt);
          }}
        >
          <FormField label="Left at">
            <FormInput type="datetime-local" required value={leftAt} onChange={(e) => setLeftAt(e.target.value)} />
          </FormField>
{cardError && (
            <p role="alert" className="text-[12px] text-[var(--danger)]">
              {cardError}
            </p>
          )}
          <button type="submit" className="fams-btn fams-btn-primary" disabled={busy || !leftAt}>
            <Check className="w-4 h-4" /> {canApply ? 'Save check-out' : 'Send for approval'}
          </button>
        </form>
      )}
      <div className="flex gap-2">
        {(!missing || otherReasons || punch.monthClosed) && (
          <button type="button" className={`fams-btn flex-1 ${missing ? 'fams-btn-outline' : 'fams-btn-primary'}`} disabled={busy} onClick={onAccept}>
            <Check className="w-4 h-4" /> {missing && !punch.monthClosed ? 'Accept other flags' : 'Accept'}
          </button>
        )}
        {canReject && <button type="button" className="fams-btn fams-btn-ghost flex-1 text-[var(--danger)]" disabled={busy} onClick={onReject}>
          <X className="w-4 h-4" /> {missing ? 'Reject check-in' : 'Reject'}
        </button>}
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
  const [canApply, setCanApply] = useState(false);
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null);
  const { user } = useAuth();

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const queue = await getReviewQueue();
      setPending(queue.pending);
      setRefused(queue.refused);
      setCanApply(queue.canApply);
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
    setFailed(null);
    try {
      await action();
      toast.success(done);
      setRejecting(null);
    } catch (err: any) {
      const message = err.message ?? 'Could not save the decision';
      setFailed({ id: punch.eventId, message });
      toast.error(message);
    } finally {
      setBusy(null);
      window.dispatchEvent(new Event(REVIEW_CHANGED));
      await load();
    }
  };

  const addCheckout = (p: ReviewPending, leftAt: string) =>
    decide(
      p,
      () =>
        submitCorrection({
          employeeCode: p.employeeCode,
          requestedBy: user?.name ?? '',
          reason: 'Forgot to check out',
          eventType: 'checked-out',
          correctedTime: new Date(leftAt).toISOString(),
          closesEventId: p.eventId,
          applyNow: canApply,
        }),
      canApply ? 'Check-out saved' : 'Sent for approval',
    );

  if (error) return <ErrorState message={error} onRetry={() => void load()} />;

  return (
    <PageShell
      title="Punch review"
      description="Flagged punches already count. Accept them, add a missing check-out, or reject to remove the punch and keep its photo."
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
              canApply={canApply}
              error={failed?.id === p.eventId ? failed.message : null}
              onCheckout={(leftAt) => void addCheckout(p, leftAt)}
              onAccept={() => void decide(p, () => acceptPunch(p.eventId), p.missingCheckout && !p.monthClosed ? 'Other flags accepted' : 'Punch accepted')}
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
            This removes the {when(rejecting.timestamp)} punch from attendance. {rejecting.monthClosed ? 'Finalized pay stays unchanged.' : 'If the day then looks unbalanced, fix it under Corrections.'}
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
