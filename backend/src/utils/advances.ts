export type AdvanceDue = {
  id: string;
  date: string;
  amount: number;
  monthlyDeduction: number | null;
  /** which pay it comes out of; normal salary unless 'ot' */
  takeFrom?: string;
  /** already taken back in other months */
  repaid: number;
};

export type Recovery = {
  lines: { advanceId: string; amount: number }[];
  deducted: number;
  /** still owed after this month */
  owed: number;
};

const paise = (n: number) => Math.round(n * 100);

/** One month's pay after tax, split into normal salary and overtime. */
export type PayPots = { salary: number; ot: number };

/**
 * What one month takes back: oldest advance first, never more than is owed or than
 * the pay it comes out of. A shortfall in one pot is not taken from the other. `most` caps both together.
 */
export function planRecovery(advances: AdvanceDue[], available: PayPots, periodEnd: string, most = Infinity): Recovery {
  const left = { salary: Math.max(0, paise(available.salary)), ot: Math.max(0, paise(available.ot)) };
  let cap = most === Infinity ? Infinity : paise(most);
  let deducted = 0;
  let owed = 0;
  const lines: Recovery['lines'] = [];

  const due = advances
    .filter((a) => a.date <= periodEnd)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  for (const a of due) {
    const remaining = Math.max(0, paise(a.amount) - paise(a.repaid));
    const instalment = a.monthlyDeduction ? paise(a.monthlyDeduction) : remaining;
    const pot = a.takeFrom === 'ot' ? 'ot' : 'salary';
    const take = Math.min(instalment, remaining, left[pot], cap);
    if (take > 0) lines.push({ advanceId: a.id, amount: take / 100 });
    left[pot] -= take;
    cap -= take;
    deducted += take;
    owed += remaining - take;
  }

  return { lines, deducted: deducted / 100, owed: owed / 100 };
}

/**
 * What all of a worker's open advances take back together: so much a month, and so much at once.
 * Null with fewer than two, when the advance's own line already says it all.
 */
export function totalCut(advances: { monthlyDeduction: number | null; owed: number }[]): { monthly: number; once: number } | null {
  const open = advances.filter((a) => a.owed > 0);
  if (open.length < 2) return null;
  const sum = (rows: typeof open) => rows.reduce((s, a) => s + Math.min(paise(a.monthlyDeduction ?? a.owed), paise(a.owed)), 0) / 100;
  return { monthly: sum(open.filter((a) => a.monthlyDeduction)), once: sum(open.filter((a) => !a.monthlyDeduction)) };
}
