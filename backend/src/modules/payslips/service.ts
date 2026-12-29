/** Reads a closed month and makes its payslips. Nothing here changes pay or attendance. */
import type { Prisma } from '@prisma/client';
import prisma, { companyId, settingKey } from '../../db';
import { companyById } from '../../core/registry';
import { isMultiCompany } from '../../core/tenant';
import { writeAuditLog } from '../../utils/audit';
import { readHolidays } from '../../utils/holidays';
import { buildPayrollSettings } from '../../utils/payrollRules';
import { readSalaryPeriod } from '../../utils/frozenSalary';
import { parsePeriodLabelBounds, type SalaryPeriodReport } from '../../utils/salaryPeriod';
import { clearSettingsCache, getSettingsMap } from '../../utils/settingsCache';
import { mergeSettings } from '../../utils/settingsDefaults';
import { daysUsed } from '../leave';
import { calendarDate } from '../punches';
import { payslipFor, type Payslip } from './rules';

// The payroll_ prefix keeps both away from anyone who is not an admin in GET /api/settings
const NAME = 'payroll_slip_name';
const ADDRESS = 'payroll_slip_address';

/**
 * The figures of a closed month, or null while it is open. The one place payslips get pay from.
 * `frozen` is false for a month closed without stored figures; `payslipsFor` makes nothing from it.
 */
async function closedMonth(month: string): Promise<{ report: SalaryPeriodReport; closedAt: Date; frozen: boolean } | null> {
  const closed = await prisma.payrollExport.findFirst({ where: { period: month, status: 'finalized', finalizedAt: { not: null } }, select: { id: true } });
  if (!closed) return null; // an open month is not worked out for nothing
  const { from, to } = parsePeriodLabelBounds(month)!;
  const { report, finalized, warning } = await readSalaryPeriod({ from, to, label: month });
  return finalized?.finalizedAt ? { report, closedAt: finalized.finalizedAt, frozen: !warning } : null;
}

export async function factoryDetails() {
  const settings = await getSettingsMap();
  const company = isMultiCompany() ? (await companyById(companyId()))?.name : null;
  return { name: settings[NAME] || company || '', address: settings[ADDRESS] || '' };
}

export async function saveFactory(details: { name: string; address: string }, actor: { name: string; ipAddress: string }) {
  await prisma.$transaction(async (tx) => {
    for (const [key, value] of [[NAME, details.name], [ADDRESS, details.address]]) {
      await tx.systemSetting.upsert({ where: settingKey(key), update: { value }, create: { key, value } });
    }
    await writeAuditLog({ actor: actor.name, action: 'Payslip Details Changed', target: 'Payslips', details: [details.name, details.address].filter(Boolean).join(', '), ipAddress: actor.ipAddress }, tx);
  });
  clearSettingsCache();
}

export type PayslipsForMonth = {
  month: string;
  closed: boolean;
  frozen: boolean;
  factory: { name: string; address: string };
  holidays: { date: string; name: string }[];
  payslips: Payslip[];
  /** Names of workers whose lines did not add up, so no payslip was made */
  held: string[];
};

/** The part of a month's payslips that depends on that month. The factory's name stays out: it is a letterhead, and may be corrected. */
export type MadePayslips = Pick<PayslipsForMonth, 'holidays' | 'payslips' | 'held'>;

/** Makes a month's payslips from its figures and today's settings, shifts and leave. Closing a month stores the result with its pay. */
export async function makePayslips(report: SalaryPeriodReport, closedAt: Date, db: Prisma.TransactionClient = prisma): Promise<MadePayslips> {
  const month = report.from.slice(0, 7);
  const settings = mergeSettings(Object.fromEntries((await db.systemSetting.findMany()).map((r) => [r.key, r.value])));
  const { weeklyOffDays, paidHolidays } = buildPayrollSettings(settings);
  const holidays = (readHolidays(settings.holiday_calendar) ?? []).filter((h) => h.date >= report.from && h.date <= report.to);
  const closedOn = calendarDate(closedAt);
  const year = month.slice(0, 4);
  const allowance = Number(settings.paid_leave_days) || 0;
  const workers = new Map((await db.worker.findMany({
    where: { employeeCode: { in: report.records.map((r) => r.employeeCode) } },
    select: {
      employeeCode: true, createdAt: true, isActive: true, leftOn: true,
      shift: { select: { startTime: true, endTime: true } },
      leaveDays: { where: { date: { gte: `${year}-01-01`, lte: report.to } }, select: { date: true, size: true, paid: true } },
    },
  })).map((w) => [w.employeeCode, w]));

  const payslips: Payslip[] = [];
  const held: string[] = [];
  for (const record of report.records) {
    // Someone with nothing earned and no leave has nothing to be shown
    if (record.salary === 0 && !record.leaveDays && !record.payItems?.length) continue;
    const w = workers.get(record.employeeCode);
    const slip = payslipFor(record, {
      from: report.from, to: report.to, lastDay: closedOn < report.to ? closedOn : report.to, weeklyOffDays, holidays,
    }, {
      shift: w?.shift ?? null,
      joined: w ? calendarDate(w.createdAt) : report.from,
      leftOn: w && !w.isActive ? w.leftOn : null,
      leaveDays: w?.leaveDays ?? [],
      leaveLeft: allowance > 0 ? Math.max(0, allowance - daysUsed(w?.leaveDays ?? [], year, paidHolidays)) : null,
    });
    if (slip) payslips.push(slip);
    else held.push(record.name);
  }
  return { holidays: holidays.filter((h) => h.paid).map(({ date, name }) => ({ date, name })), payslips, held };
}

export async function payslipsFor(month: string): Promise<PayslipsForMonth> {
  const factory = await factoryDetails();
  const found = await closedMonth(month);
  if (!found) return { month, closed: false, frozen: false, factory, holidays: [], payslips: [], held: [] };
  const { report, closedAt, frozen } = found;
  // Without the pay saved at closing, a later wage change would alter a payslip already handed out: none are made, sent or opened
  if (!frozen) return { month, closed: true, frozen, factory, holidays: [], payslips: [], held: [] };
  // Months closed before payslips were stored, but with their pay saved, get their day marks from today's settings
  const { holidays, payslips, held } = report.madePayslips ?? (await makePayslips(report, closedAt));
  return { month, closed: true, frozen, factory, holidays, payslips, held };
}
