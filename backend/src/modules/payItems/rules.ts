/**
 * Bonus and deductions: one-off amounts for one worker's month. No database access. The owner's rules:
 * no tax on a bonus, advances are never taken from a bonus, and pay never goes below zero.
 */
export type PayItemKind = 'bonus' | 'deduction';
export type PayItemLine = { id: string; kind: PayItemKind; amount: number; reason: string };

export const MAX_AMOUNT = 1_000_000;
export const MAX_REASON = 40;
export const MAX_ITEMS = 12;

const paise = (rupees: number) => Math.round(rupees * 100);
const sum = (items: PayItemLine[], kind: PayItemKind) => items.reduce((n, i) => n + (i.kind === kind ? paise(i.amount) : 0), 0) / 100;

export const totals = (items: PayItemLine[]) => ({ bonus: sum(items, 'bonus'), deductions: sum(items, 'deduction') });

/** What to hand over: wages after tax, plus bonus, less deductions and advances. */
export const finalPay = (r: { net: number; bonus: number; deductions: number; advanceDeducted: number }): number =>
  (paise(r.net) + paise(r.bonus) - paise(r.deductions) - paise(r.advanceDeducted)) / 100;

/**
 * The most that advances may take. Deductions use up the bonus first; what they need beyond it comes
 * out of wages, and advances wait for a later month rather than push the pay below zero.
 */
export const mostForAdvances = (r: { net: number; bonus: number; deductions: number }): number =>
  Math.max(0, paise(r.net) - Math.max(0, paise(r.deductions) - paise(r.bonus))) / 100;

/** Whether the rest covers the deductions once a bonus is gone. Advances give way first, so they do not count. */
export const coveredWithout = (r: { net: number; bonus: number; deductions: number }, bonus: number): boolean =>
  paise(r.net) + paise(r.bonus) - paise(bonus) >= paise(r.deductions);

export type NewPayItem = { id: string; employeeCode: string; month: string; kind: PayItemKind; amount: number; reason: string };

export function readPayItem(body: unknown, thisMonth: string): { ok: true; value: NewPayItem } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const bad = (error: string) => ({ ok: false as const, error });
  // Made by the app for each new entry, so pressing the button twice saves one
  if (typeof b.id !== 'string' || !/^[0-9a-f-]{36}$/.test(b.id)) return bad('Reload the page and try again');
  if (typeof b.employeeCode !== 'string' || !b.employeeCode.trim()) return bad('Pick a worker');
  if (typeof b.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(b.month)) return bad('Pick a month');
  if (b.month > thisMonth) return bad('That month has not started yet');
  if (b.kind !== 'bonus' && b.kind !== 'deduction') return bad('Choose bonus or deduction');
  if (typeof b.amount !== 'number' || !Number.isFinite(b.amount) || paise(b.amount) <= 0) return bad('Enter an amount');
  if (b.amount > MAX_AMOUNT) return bad('That amount is too large');
  const reason = typeof b.reason === 'string' ? b.reason.replace(/\s+/g, ' ').trim() : '';
  if (!reason) return bad('Say what it is for. It is printed on the payslip.');
  if (reason.length > MAX_REASON) return bad(`Keep the reason under ${MAX_REASON} letters`);
  return { ok: true, value: { id: b.id, employeeCode: b.employeeCode.trim(), month: b.month, kind: b.kind, amount: paise(b.amount) / 100, reason } };
}
