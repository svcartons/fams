const CHIPS = {
  'checked-in':  ['In', 'in'],
  'tea-break':   ['Tea break', 'late'],
  'lunch-break': ['Lunch', 'late'],
  'checked-out': ['Out', 'out'],
  absent:        ['Absent', 'check'],
  offline:       ['Offline', 'late'],
} as const;

export function StatusBadge({ status }: { status: keyof typeof CHIPS; size?: 'sm' | 'md' }) {
  const [label, tone] = CHIPS[status] ?? [status, 'out'];
  return <span className={`fams-chip is-${tone}`}>{label}</span>;
}
