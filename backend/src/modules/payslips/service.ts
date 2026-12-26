/** Reads a closed month and makes its payslips. Nothing here changes pay or attendance. */
import prisma, { companyId, settingKey } from '../../db';
import { companyById } from '../../core/registry';
import { isMultiCompany } from '../../core/tenant';
import { writeAuditLog } from '../../utils/audit';
import { readHolidays } from '../../utils/holidays';
import { buildPayrollSettings } from '../../utils/payrollRules';
import { buildSalaryPeriodReport, parsePeriodLabelBounds, type SalaryPeriodReport } from '../../utils/salaryPeriod';
import { clearSettingsCache, getSettingsMap } from '../../utils/settingsCache';
import { daysUsed } from '../leave';
import { calendarDate } from '../punches';
import { payslipFor, type Payslip } from './rules';

// The payroll_ prefix keeps both away from anyone who is not an admin in GET /api/settings
const NAME = 'payroll_slip_name';
const ADDRESS = 'payroll_slip_address';

/**
 * The figures of a closed month, or null while it is open. The one place payslips get pay from.
 * Once closing a month stores its figures (`reportSnapshot`), those are used as they are. Without
 * them the month is worked out again, and `frozen` is false so the screen can say so.
 */
async function closedMonth(month: string): Promise<{ report: SalaryPeriodReport; closedAt: Date; frozen: boolean } | null> {
  const row = await prisma.payrollExport.findFirst({
    where: { period: month, status: 'finalized', finalizedAt: { not: null } },
    orderBy: { generatedAt: 'desc' },
  });
  if (!row?.finalizedAt) return null;
  const saved = (row as { reportSnapshot?: string | null }).reportSnapshot;
  if (saved) return { report: JSON.parse(saved) as SalaryPeriodReport, closedAt: row.finalizedAt, frozen: true };
  const { from, to } = parsePeriodLabelBounds(month)!;
  return { report: await buildSalaryPeriodReport({ from, to, periodLabel: month }), closedAt: row.finalizedAt, frozen: false };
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

export async function payslipsFor(month: string): Promise<PayslipsForMonth> {
  const factory = await factoryDetails();
  const found = await closedMonth(month);
  if (!found) return { month, closed: false, frozen: false, factory, holidays: [], payslips: [], held: [] };

  const { report, closedAt, frozen } = found;
  const settings = await getSettingsMap();
  const { weeklyOffDays, paidHolidays } = buildPayrollSettings(settings);
  const holidays = (readHolidays(settings.holiday_calendar) ?? []).filter((h) => h.date >= report.from && h.date <= report.to);
  const closedOn = calendarDate(closedAt);
  const year = month.slice(0, 4);
  const allowance = Number(settings.paid_leave_days) || 0;
  const workers = new Map((await prisma.worker.findMany({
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
  return { month, closed: true, frozen, factory, holidays: holidays.filter((h) => h.paid).map(({ date, name }) => ({ date, name })), payslips, held };
}
