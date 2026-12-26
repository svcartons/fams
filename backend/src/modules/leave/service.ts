/** Leave and the holiday calendar. Every change is saved together with its audit record, or not at all. */
import type { Prisma } from '@prisma/client';
import prisma, { companyId, settingKey, workerCode } from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { readHolidays, type Holiday } from '../../utils/holidays';
import { buildPayrollSettings } from '../../utils/payrollRules';
import { finalizedPeriodOf } from '../../utils/salaryPeriod';
import { clearSettingsCache } from '../../utils/settingsCache';
import { mergeSettings } from '../../utils/settingsDefaults';
import { withWorkerLock } from '../punches';
import { daysUsed, leaveDates, paidPart, type LeaveRequest, type SkippedDay } from './rules';

export type Actor = { name: string; ipAddress: string };
type Tx = Prisma.TransactionClient;
/** Something the person asked for that cannot be done, with the reason to show them. */
export class Refused extends Error {
  constructor(message: string, readonly status = 409, readonly code?: string) {
    super(message);
  }
}

const CALENDAR = 'holiday_calendar';
export const ALLOWANCE = 'paid_leave_days';
const nice = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' });

/** Read inside the transaction, never from the cache: another admin may have changed them a moment ago. */
const freshSettings = async (tx: Tx) =>
  mergeSettings(Object.fromEntries((await tx.systemSetting.findMany()).map((r) => [r.key, r.value])));

async function refuseClosed(tx: Tx, dates: string[]) {
  const period = await finalizedPeriodOf(dates, tx);
  if (period) throw new Refused(`The pay for ${period} is closed. Reopen that month on the Salary page first.`, 409, 'PAYROLL_FINALIZED');
}

export type LeaveResult = { days: number; paid: number; unpaid: number; left: number; skipped: SkippedDay[] };

/** Records leave, or with `preview` only says what recording it would do. */
export async function recordLeave(request: LeaveRequest, actor: Actor): Promise<LeaveResult> {
  const worker = await prisma.worker.findUnique({ where: workerCode(request.employeeCode), select: { id: true, name: true, employeeCode: true, isActive: true } });
  if (!worker?.isActive) throw new Refused('Worker not found', 404);

  // One change at a time for each worker, so two supervisors cannot both spend the last paid day
  return withWorkerLock(worker.id, async (tx) => {
    const settings = await freshSettings(tx);
    const { weeklyOffDays, paidHolidays } = buildPayrollSettings(settings);
    const { dates, skipped } = leaveDates(request.from, request.to, weeklyOffDays, paidHolidays);
    if (!dates.length) throw new Refused('No leave is needed: these days are weekly offs or paid holidays.', 400);
    await refuseClosed(tx, dates);

    const years = [...new Set(dates.map((d) => d.slice(0, 4)))];
    const saved = await tx.leaveDay.findMany({ where: { workerId: worker.id, date: { gte: `${years[0]}-01-01`, lte: `${years[years.length - 1]}-12-31` } } });
    const taken = saved.find((s) => dates.includes(s.date));
    if (taken) throw new Refused(`${worker.name} already has leave on ${nice(taken.date)}.`);

    // Work already on record is not hidden under a full day's leave
    if (request.size === 1) {
      const worked = await tx.attendanceEvent.findFirst({ where: { workerId: worker.id, workDate: { in: dates } }, orderBy: { workDate: 'asc' }, select: { workDate: true } })
        ?? await tx.dailyOverride.findFirst({ where: { workerId: worker.id, date: { in: dates }, hours: { gt: 0 } }, orderBy: { date: 'asc' }, select: { date: true } });
      if (worked) {
        const date = 'date' in worked ? worked.date : worked.workDate!;
        throw new Refused(`${worker.name} worked on ${nice(date)}. Record a half day for that day, or leave it out.`);
      }
    }

    const allowance = Number(settings[ALLOWANCE]) || 0;
    const left = Object.fromEntries(years.map((y) => [y, Math.max(0, allowance - daysUsed(saved, y, paidHolidays))]));
    const rows = dates.map((date) => {
      const year = date.slice(0, 4);
      const paid = request.paid ? paidPart(request.size, left[year]) : 0;
      left[year] -= paid;
      return { workerId: worker.id, date, size: request.size, paid, note: request.note, createdBy: actor.name };
    });
    const paid = rows.reduce((n, r) => n + r.paid, 0);
    const result = { days: dates.length * request.size, paid, unpaid: dates.length * request.size - paid, left: left[years[years.length - 1]], skipped };
    if (request.preview) return result;

    await tx.leaveDay.createMany({ data: rows });
    await writeAuditLog({
      actor: actor.name,
      action: 'Leave Recorded',
      target: `${worker.name} (${worker.employeeCode})`,
      details: `${request.from}${request.to === request.from ? '' : ` to ${request.to}`}: ${result.days} day(s), ${result.paid} paid, ${result.unpaid} unpaid.${request.note ? ` Note: ${request.note}` : ''}`,
      ipAddress: actor.ipAddress,
    }, tx);
    return result;
  });
}

/** Removes leave days. Asking again for days already removed changes nothing. */
export async function removeLeave(ids: string[], actor: Actor): Promise<{ removed: number }> {
  const first = await prisma.leaveDay.findFirst({ where: { id: { in: ids } }, select: { workerId: true } });
  if (!first) return { removed: 0 };
  return withWorkerLock(first.workerId, async (tx) => {
    const rows = await tx.leaveDay.findMany({ where: { id: { in: ids }, workerId: first.workerId }, include: { worker: { select: { name: true, employeeCode: true } } }, orderBy: { date: 'asc' } });
    if (!rows.length) return { removed: 0 };
    await refuseClosed(tx, rows.map((r) => r.date));
    await tx.leaveDay.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await writeAuditLog({
      actor: actor.name,
      action: 'Leave Removed',
      target: `${rows[0].worker.name} (${rows[0].worker.employeeCode})`,
      details: rows.map((r) => `${r.date} (${r.size === 1 ? 'full' : 'half'} day, ${r.paid} paid)`).join(', '),
      ipAddress: actor.ipAddress,
    }, tx);
    return { removed: rows.length };
  });
}

type Change = { date: string; next: Holiday | null; action: string; details: string };

/** Changes the calendar one admin at a time, so neither of two changes made together is lost. */
async function editCalendar(actor: Actor, edit: (saved: Map<string, Holiday>) => Change[]): Promise<number> {
  const changed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`holidays:${companyId()}`}))`;
    const row = await tx.systemSetting.findUnique({ where: settingKey(CALENDAR) });
    const saved = readHolidays(row?.value);
    // Saving over a calendar that cannot be read would lose every holiday in it
    if (!saved) throw new Refused('The saved holidays cannot be read. Nothing was changed. Please report this problem.', 500);
    const calendar = new Map(saved.map((h) => [h.date, h]));
    const changes = edit(calendar);
    if (!changes.length) return 0;
    await refuseClosed(tx, changes.map((c) => c.date));
    for (const c of changes) {
      if (c.next) calendar.set(c.date, c.next);
      else calendar.delete(c.date);
      await writeAuditLog({ actor: actor.name, action: c.action, target: c.date, details: c.details, ipAddress: actor.ipAddress }, tx);
    }
    const value = JSON.stringify([...calendar.values()].sort((a, b) => a.date.localeCompare(b.date)));
    await tx.systemSetting.upsert({ where: settingKey(CALENDAR), update: { value }, create: { key: CALENDAR, value } });
    return changes.length;
  }, { maxWait: 10_000, timeout: 20_000 });
  clearSettingsCache();
  return changed;
}

const described = (h: Holiday) => `${h.name}, ${h.paid ? 'paid' : 'unpaid'}`;

export const saveHoliday = (holiday: Holiday, actor: Actor) =>
  editCalendar(actor, (calendar) => {
    const saved = calendar.get(holiday.date);
    if (saved && saved.name === holiday.name && saved.paid === holiday.paid) return [];
    return [{ date: holiday.date, next: holiday, action: saved ? 'Holiday Changed' : 'Holiday Added', details: saved ? `From ${described(saved)} to ${described(holiday)}` : described(holiday) }];
  });

/** Adds several days at once, all or none. A day that is already a holiday keeps its own name and pay. */
export const addHolidays = (dates: string[], name: string, paid: boolean, actor: Actor) =>
  editCalendar(actor, (calendar) =>
    [...new Set(dates)].filter((date) => !calendar.has(date)).map((date) => {
      const next = { date, name, paid };
      return { date, next, action: 'Holiday Added', details: described(next) };
    }));

export const removeHoliday = (date: string, actor: Actor) =>
  editCalendar(actor, (calendar) => {
    const saved = calendar.get(date);
    return saved ? [{ date, next: null, action: 'Holiday Removed', details: described(saved) }] : [];
  });

export async function saveAllowance(days: number, actor: Actor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const before = await tx.systemSetting.findUnique({ where: settingKey(ALLOWANCE) });
    if (Number(before?.value ?? 0) === days) return;
    await tx.systemSetting.upsert({ where: settingKey(ALLOWANCE), update: { value: String(days) }, create: { key: ALLOWANCE, value: String(days) } });
    await writeAuditLog({ actor: actor.name, action: 'Paid Leave Changed', target: 'Paid leave days a year', details: `From ${before?.value ?? 0} to ${days}. Leave already recorded stays as it was.`, ipAddress: actor.ipAddress }, tx);
  });
  clearSettingsCache();
}
