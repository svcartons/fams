import type { LiveWorker } from '../../api/client';

const CHIPS = {
  'checked-in':  ['In', 'in'],
  'tea-break':   ['Tea break', 'late'],
  'lunch-break': ['Lunch', 'late'],
  'checked-out': ['Out', 'out'],
  absent:        ['Absent', 'check'],
  'not-in-yet':  ['Not in yet', 'late'],
  holiday:       ['Holiday', 'out'],
  leave:         ['On leave', 'out'],
  offline:       ['Offline', 'late'],
} as const;

/** "Absent" only once the shift is over; until then the worker may still come. */
export const shownStatus = (w: Pick<LiveWorker, 'status' | 'notInYet' | 'off'>) => w.off ?? (w.notInYet ? 'not-in-yet' : w.status);

export function StatusBadge({ status }: { status: keyof typeof CHIPS; size?: 'sm' | 'md' }) {
  const [label, tone] = CHIPS[status] ?? [status, 'out'];
  return <span className={`fams-chip is-${tone}`}>{label}</span>;
}
