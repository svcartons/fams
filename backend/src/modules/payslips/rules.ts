/**
 * Turns one worker's closed month into the lines of a payslip. No database access, and no pay is
 * worked out here: every amount is one the salary report already holds, or a sum of its days.
 */
import type { SalaryDayBreakdown, SalaryWorkerRecord } from '../../utils/salaryPeriod';

/** P worked, h half leave half work, L paid leave, U unpaid leave, H paid holiday, N unpaid holiday, W weekly off, A absent, M check-out missing, '' not counted */
export type DayMark = 'P' | 'h' | 'L' | 'U' | 'H' | 'N' | 'W' | 'A' | 'M' | '';
export type PayslipLine = {
  kind: 'fullDays' | 'partDays' | 'offDays' | 'holiday' | 'leave' | 'overtime' | 'bonus' | 'tax' | 'advance' | 'deduction';
  /** What a bonus or deduction was for, as typed */
  reason?: string;
  days?: number;
  hours?: number;
  /** Only when quantity times rate is exactly the amount */
  rate?: number;
  amount: number;
};
export type Payslip = {
  employeeCode: string;
  name: string;
  department: string;
  shift: { start: string; end: string } | null;
  days: DayMark[];
  earned: PayslipLine[];
  totalEarned: number;
  taken: PayslipLine[];
  totalTaken: number;
  toPay: number;
  advance: { before: number; left: number } | null;
  leave: { used: number; left: number } | null;
};

export type PayslipMonth = {
  from: string;
  to: string;
  /** The last day that counts: a month closed early has no marks after it */
  lastDay: string;
  weeklyOffDays: number[];
  holidays: { date: string; name: string; paid: boolean }[];
};
export type PayslipWorker = {
  shift: { startTime: string; endTime: string } | null;
  joined: string;
  leftOn: string | null;
  leaveDays: { date: string; size: number; paid: number }[];
  /** Null when the factory gives no paid leave */
  leaveLeft: number | null;
};

const paise = (rupees: number) => Math.round(rupees * 100);
const sum = (list: number[]) => list.reduce((a, b) => a + paise(b), 0) / 100;

export function monthDates(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

function markFor(date: string, day: SalaryDayBreakdown | undefined, month: PayslipMonth, worker: PayslipWorker): DayMark {
  const leave = worker.leaveDays.find((l) => l.date === date);
  const holiday = month.holidays.find((h) => h.date === date);
  if (day && day.hours > 0) return leave && !holiday?.paid ? 'h' : 'P';
  if (day?.status === 'incomplete') return 'M';
  if (day?.status === 'holiday') return 'H';
  if (leave && day) return leave.paid > 0 ? 'L' : 'U';
  if (date > month.lastDay || date < worker.joined || (worker.leftOn && date > worker.leftOn)) return '';
  if (month.weeklyOffDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())) return 'W';
  return holiday ? 'N' : 'A';
}

/** Null when the lines do not add up to the month's own totals: no payslip is better than a wrong one. */
export function payslipFor(record: SalaryWorkerRecord, month: PayslipMonth, worker: PayslipWorker): Payslip | null {
  const wage = record.dailyWage;
  const isOff = (date: string) => month.weeklyOffDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay()) || month.holidays.some((h) => h.date === date);
  const paidWork = record.dailyBreakdown.filter((d) => paise(d.regularPay) > 0);
  const off = paidWork.filter((d) => isOff(d.date));
  const full = paidWork.filter((d) => !isOff(d.date) && paise(d.regularPay) === paise(wage));
  const part = paidWork.filter((d) => !off.includes(d) && !full.includes(d));
  const holiday = record.dailyBreakdown.filter((d) => paise(d.holidayPay ?? 0) > 0);
  const hours = (list: SalaryDayBreakdown[]) => Math.round(list.reduce((n, d) => n + d.regularHours, 0) * 100) / 100;
  const rate = (quantity: number, each: number, amount: number) => (paise(quantity * each) === paise(amount) ? each : undefined);

  const earned: PayslipLine[] = [];
  const add = (line: PayslipLine) => { if (paise(line.amount) > 0) earned.push(line); };
  add({ kind: 'fullDays', days: full.length, rate: wage, amount: sum(full.map((d) => d.regularPay)) });
  add({ kind: 'partDays', days: part.length, hours: hours(part), amount: sum(part.map((d) => d.regularPay)) });
  add({ kind: 'offDays', days: off.length, hours: hours(off), amount: sum(off.map((d) => d.regularPay)) });
  const holidayPay = record.holidayPay ?? 0;
  add({ kind: 'holiday', days: holiday.length, rate: rate(holiday.length, wage, holidayPay), amount: holidayPay });
  const leavePay = record.leavePay ?? 0;
  add({ kind: 'leave', days: record.paidLeaveDays, rate: rate(record.paidLeaveDays ?? 0, wage, leavePay), amount: leavePay });
  add({ kind: 'overtime', hours: record.overtimeHours, rate: rate(record.overtimeHours, record.overtimeRate, record.overtimePay), amount: record.overtimePay });

  // A month stored before bonuses existed has none of these
  const items = record.payItems ?? [];
  const listed = (kind: 'bonus' | 'deduction'): PayslipLine[] => {
    const mine = items.filter((i) => i.kind === kind);
    // Many small entries become one line, so the payslip stays on one page
    return mine.length > 2 ? [{ kind, amount: sum(mine.map((i) => i.amount)) }] : mine.map((i) => ({ kind, reason: i.reason, amount: i.amount }));
  };
  const bonus = record.bonus ?? 0;
  earned.push(...listed('bonus'));

  const taken: PayslipLine[] = [];
  if (paise(record.tax) > 0) taken.push({ kind: 'tax', amount: record.tax });
  if (paise(record.advanceDeducted) > 0) taken.push({ kind: 'advance', amount: record.advanceDeducted });
  taken.push(...listed('deduction'));

  const totalTaken = sum(taken.map((l) => l.amount));
  const totalEarned = sum([record.salary, bonus]);
  const addsUp = paise(sum(earned.map((l) => l.amount))) === paise(totalEarned)
    && paise(totalEarned) - paise(totalTaken) === paise(record.finalPay);
  if (!addsUp) return null;

  const byDate = new Map(record.dailyBreakdown.map((d) => [d.date, d]));
  const before = sum([record.advanceDeducted, record.advanceOwed]);
  const used = record.leaveDays ?? 0;
  return {
    employeeCode: record.employeeCode,
    name: record.name,
    department: record.department,
    shift: worker.shift ? { start: worker.shift.startTime, end: worker.shift.endTime } : null,
    days: monthDates(month.from, month.to).map((date) => markFor(date, byDate.get(date), month, worker)),
    earned,
    totalEarned,
    taken,
    totalTaken,
    toPay: record.finalPay,
    advance: before > 0 ? { before, left: record.advanceOwed } : null,
    leave: worker.leaveLeft !== null || used > 0 ? { used, left: worker.leaveLeft ?? 0 } : null,
  };
}

export const MAX_NAME = 80;
export const MAX_ADDRESS = 160;
export function readFactory(body: unknown): { name: string; address: string } | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.name !== 'string' || typeof b.address !== 'string') return null;
  const name = b.name.trim();
  const address = b.address.trim();
  return name && name.length <= MAX_NAME && address.length <= MAX_ADDRESS ? { name, address } : null;
}
