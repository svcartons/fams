export type AdvanceDue = {
  id: string;
  date: string;
  amount: number;
  monthlyDeduction: number | null;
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

/** What one month takes back: oldest advance first, never more than is owed or than the salary. */
export function planRecovery(advances: AdvanceDue[], available: number, periodEnd: string): Recovery {
  let left = Math.max(0, paise(available));
  let deducted = 0;
  let owed = 0;
  const lines: Recovery['lines'] = [];

  const due = advances
    .filter((a) => a.date <= periodEnd)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));

  for (const a of due) {
    const remaining = Math.max(0, paise(a.amount) - paise(a.repaid));
    const instalment = a.monthlyDeduction ? paise(a.monthlyDeduction) : remaining;
    const take = Math.min(instalment, remaining, left);
    if (take > 0) lines.push({ advanceId: a.id, amount: take / 100 });
    left -= take;
    deducted += take;
    owed += remaining - take;
  }

  return { lines, deducted: deducted / 100, owed: owed / 100 };
}
