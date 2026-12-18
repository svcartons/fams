import prisma from '../db';
import { getSettingsMap } from './settingsCache';
import { buildPayrollSettings, computeDailyPayFromSplit, dayRules } from './payrollRules';
import { computeDayWork, dayShiftTimes, splitRegularAndOvertime } from './attendanceCalc';
import { shiftHours } from './shiftTimes';
import { calendarDate } from '../modules/punches';
import { planRecovery, type PayPots } from './advances';

export type SalaryDayBreakdown = {
  date: string;
  regularHours: number;
  overtimeHours: number;
  hours: number;
  regularPay: number;
  overtimePay: number;
  dayPay: number;
  tax: number;
  net: number;
  status: string;
  isOverridden: boolean;
};

export type SalaryWorkerRecord = {
  employeeCode: string;
  name: string;
  department: string;
  role: string;
  dailyWage: number;
  overtimeRate: number;
  daysPresent: number;
  incompleteDays: number;
  totalRegularHours: number;
  baseSalary: number;
  overtimeHours: number;
  overtimePay: number;
  salary: number;
  tax: number;
  net: number;
  /** taken back from advances this month */
  advanceDeducted: number;
  /** net minus advanceDeducted: what to hand over */
  finalPay: number;
  advanceOwed: number;
  isActive: boolean;
  dailyBreakdown: SalaryDayBreakdown[];
};

export type SalaryPeriodReport = {
  periodLabel: string;
  from: string;
  to: string;
  currency: string;
  totalPayout: number;
  totalTax: number;
  totalNet: number;
  totalAdvance: number;
  totalFinal: number;
  incompleteDayCount: number;
  records: SalaryWorkerRecord[];
};

export type PeriodBounds = { from: string; to: string; label: string };

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function daysInMonth(y: number, m: number) {
  return new Date(y, m, 0).getDate();
}

function addDays(dateStr: string, delta: number): string {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Resolve a payroll period into inclusive workDate bounds. */
export function resolvePeriodBounds(opts: {
  period?: string;
  month?: string;
  from?: string;
  to?: string;
  payrollPeriod?: string;
  todayWorkDate: string;
}): PeriodBounds {
  if (opts.from && opts.to && /^\d{4}-\d{2}-\d{2}$/.test(opts.from) && /^\d{4}-\d{2}-\d{2}$/.test(opts.to)) {
    return { from: opts.from, to: opts.to, label: `${opts.from} to ${opts.to}` };
  }

  const monthMatch = (opts.month || opts.period || '').match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const y = Number(monthMatch[1]);
    const m = Number(monthMatch[2]);
    const from = `${y}-${pad2(m)}-01`;
    const to = `${y}-${pad2(m)}-${pad2(daysInMonth(y, m))}`;
    return { from, to, label: `${y}-${pad2(m)}` };
  }

  // period like "2026-05-01_to_2026-05-15"
  const rangeMatch = (opts.period || '').match(/^(\d{4}-\d{2}-\d{2})_to_(\d{4}-\d{2}-\d{2})$/);
  if (rangeMatch) {
    return { from: rangeMatch[1], to: rangeMatch[2], label: `${rangeMatch[1]} to ${rangeMatch[2]}` };
  }

  const cycle = (opts.payrollPeriod || 'monthly').toLowerCase();
  const today = opts.todayWorkDate;
  const [ty, tm] = today.split('-').map(Number);

  if (cycle === 'weekly') {
    const d = new Date(today + 'T12:00:00Z');
    const dow = d.getUTCDay(); // 0 Sun
    const from = addDays(today, -dow);
    const to = addDays(from, 6);
    return { from, to, label: `${from}_to_${to}` };
  }

  if (cycle === 'biweekly') {
    const to = today;
    const from = addDays(today, -13);
    return { from, to, label: `${from}_to_${to}` };
  }

  if (cycle === 'semimonthly') {
    const day = Number(today.slice(8, 10));
    if (day <= 15) {
      const from = `${ty}-${pad2(tm)}-01`;
      const to = `${ty}-${pad2(tm)}-15`;
      return { from, to, label: `${from}_to_${to}` };
    }
    const from = `${ty}-${pad2(tm)}-16`;
    const to = `${ty}-${pad2(tm)}-${pad2(daysInMonth(ty, tm))}`;
    return { from, to, label: `${from}_to_${to}` };
  }

  // monthly default
  const from = `${ty}-${pad2(tm)}-01`;
  const to = `${ty}-${pad2(tm)}-${pad2(daysInMonth(ty, tm))}`;
  return { from, to, label: `${ty}-${pad2(tm)}` };
}

function eventWorkDate(e: { workDate: string | null; timestamp: Date }): string {
  return e.workDate || calendarDate(new Date(e.timestamp));
}

/** Build salary report for an inclusive workDate range. */
export async function buildSalaryPeriodReport(opts: {
  from: string;
  to: string;
  periodLabel?: string;
}): Promise<SalaryPeriodReport> {
  const settings = await getSettingsMap();
  const ps = buildPayrollSettings(settings);
  const now = new Date();
  const currency = settings.payroll_currency || 'INR';

  const workers = await prisma.worker.findMany({
    where: {
      OR: [
        { isActive: true },
        // A removed worker is still paid for days set by hand, not only days they punched
        { dailyOverrides: { some: { date: { gte: opts.from, lte: opts.to } } } },
        {
          attendanceEvents: {
            some: {
              OR: [
                { workDate: { gte: opts.from, lte: opts.to } },
                {
                  AND: [
                    { workDate: null },
                    { timestamp: { gte: new Date(opts.from + 'T00:00:00.000Z'), lte: new Date(opts.to + 'T23:59:59.999Z') } },
                  ],
                },
              ],
            },
          },
        },
      ],
    },
    include: {
      shift: true,
      attendanceEvents: {
        where: {
          OR: [
            { workDate: { gte: opts.from, lte: opts.to } },
            { workDate: null },
          ],
        },
        orderBy: { timestamp: 'asc' },
      },
      dailyOverrides: {
        where: { date: { gte: opts.from, lte: opts.to } },
      },
    },
    orderBy: { employeeCode: 'asc' },
  });

  let incompleteDayCount = 0;

  const records: SalaryWorkerRecord[] = (workers
    .map((w) => {
      const overrideMap = new Map(
        w.dailyOverrides.map((o) => [
          o.date,
          {
            regularHours: o.regularHours ?? null,
            overtimeHours: o.overtimeHours ?? null,
            hours: o.hours,
          },
        ]),
      );

      const eventsByDay = new Map<string, typeof w.attendanceEvents>();
      for (const e of w.attendanceEvents) {
        const d = eventWorkDate(e);
        if (d < opts.from || d > opts.to) continue;
        if (!eventsByDay.has(d)) eventsByDay.set(d, []);
        eventsByDay.get(d)!.push(e);
      }
      for (const o of w.dailyOverrides) {
        if (!eventsByDay.has(o.date)) eventsByDay.set(o.date, []);
      }

      let totalBaseSalary = 0;
      let totalOvertimePay = 0;
      let totalRegularHours = 0;
      let totalOvertimeHours = 0;
      let totalTax = 0;
      let totalNet = 0;
      let daysPresent = 0;
      let incompleteDays = 0;

      const dailyBreakdown: SalaryDayBreakdown[] = [];

      eventsByDay.forEach((dayEvents, date) => {
        const dayWork = computeDayWork(dayEvents, dayRules(ps, w.shift), now);
        const override = overrideMap.get(date);
        const fullShift = shiftHours(dayShiftTimes(dayEvents, w.shift));

        let { regularHours, overtimeHours } = dayWork;
        if (override) {
          if (override.regularHours != null && override.overtimeHours != null) {
            regularHours = override.regularHours;
            overtimeHours = override.overtimeHours;
          } else {
            ({ regularHours, overtimeHours } = splitRegularAndOvertime(override.hours, fullShift));
          }
        }

        const pay = computeDailyPayFromSplit(regularHours, overtimeHours, date, w, ps, fullShift);
        const hours = regularHours + overtimeHours;

        if (dayWork.status === 'incomplete') {
          incompleteDays += 1;
          incompleteDayCount += 1;
        }

        dailyBreakdown.push({
          date,
          regularHours: pay.regularHours,
          overtimeHours: pay.overtimeHours,
          hours: parseFloat(hours.toFixed(2)),
          regularPay: pay.basePay,
          overtimePay: pay.otPay,
          dayPay: pay.gross,
          tax: pay.tax,
          net: pay.net,
          status: dayWork.status,
          isOverridden: !!override,
        });

        if (hours > 0 || dayWork.hasCheckIn) {
          if (hours > 0) daysPresent += 1;
          totalBaseSalary += pay.basePay;
          totalOvertimePay += pay.otPay;
          totalRegularHours += pay.regularHours;
          totalOvertimeHours += pay.overtimeHours;
          totalTax += pay.tax;
          totalNet += pay.net;
        }
      });

      return {
        employeeCode: w.employeeCode,
        name: w.name,
        department: w.department,
        role: w.role,
        dailyWage: w.dailyWage,
        overtimeRate: w.overtimeRate,
        daysPresent,
        incompleteDays,
        totalRegularHours: parseFloat(totalRegularHours.toFixed(2)),
        baseSalary: parseFloat(totalBaseSalary.toFixed(2)),
        overtimeHours: parseFloat(totalOvertimeHours.toFixed(2)),
        overtimePay: parseFloat(totalOvertimePay.toFixed(2)),
        salary: parseFloat((totalBaseSalary + totalOvertimePay).toFixed(2)),
        tax: parseFloat(totalTax.toFixed(2)),
        net: parseFloat(totalNet.toFixed(2)),
        isActive: w.isActive,
        advanceDeducted: 0,
        finalPay: parseFloat(totalNet.toFixed(2)),
        advanceOwed: 0,
        dailyBreakdown: dailyBreakdown.sort((a, b) => a.date.localeCompare(b.date)),
      };
    }) as SalaryWorkerRecord[])
    .filter((r) => r.isActive || r.salary > 0);

  // Advances come off monthly salaries only
  if (/^\d{4}-\d{2}$/.test(opts.periodLabel || '')) {
    await applyAdvances(records, opts.periodLabel!, opts.to);
  }

  const totalPayout = records.reduce((sum, r) => sum + r.salary, 0);
  const totalTax = records.reduce((sum, r) => sum + r.tax, 0);
  const totalNet = records.reduce((sum, r) => sum + r.net, 0);
  const totalAdvance = records.reduce((sum, r) => sum + r.advanceDeducted, 0);
  const totalFinal = records.reduce((sum, r) => sum + r.finalPay, 0);

  return {
    periodLabel: opts.periodLabel || `${opts.from} to ${opts.to}`,
    from: opts.from,
    to: opts.to,
    currency,
    totalPayout: parseFloat(totalPayout.toFixed(2)),
    totalTax: parseFloat(totalTax.toFixed(2)),
    totalNet: parseFloat(totalNet.toFixed(2)),
    totalAdvance: parseFloat(totalAdvance.toFixed(2)),
    totalFinal: parseFloat(totalFinal.toFixed(2)),
    incompleteDayCount,
    records,
  };
}

/** Overtime's share of the pay after tax is its share of the gross. */
function payPots(r: SalaryWorkerRecord): PayPots {
  const ot = r.salary > 0 ? Math.round((r.net * r.overtimePay * 100) / r.salary) / 100 : 0;
  return { salary: Math.round((r.net - ot) * 100) / 100, ot };
}

/**
 * A finalized month shows what it recorded. An open month shows what finalizing it
 * now would take, which never counts the same money as another month.
 */
async function applyAdvances(records: SalaryWorkerRecord[], period: string, periodEnd: string) {
  const finalized = await prisma.payrollExport.findFirst({
    where: { period, finalizedAt: { not: null }, status: 'finalized' },
  });
  const advances = await prisma.advance.findMany({ include: { repayments: true, worker: true } });
  const paise = (rows: { amount: number }[]) => rows.reduce((s, r) => s + Math.round(r.amount * 100), 0);

  for (const record of records) {
    const mine = advances.filter((a) => a.worker.employeeCode === record.employeeCode);
    if (!mine.length) continue;

    if (finalized) {
      const taken = paise(mine.flatMap((a) => a.repayments.filter((r) => r.period === period)));
      const given = mine.filter((a) => a.date <= periodEnd);
      const repaidByThen = paise(given.flatMap((a) => a.repayments.filter((r) => r.period <= period)));
      record.advanceDeducted = taken / 100;
      record.advanceOwed = (paise(given) - repaidByThen) / 100;
    } else {
      const plan = planRecovery(
        mine.map((a) => ({
          id: a.id,
          date: a.date,
          amount: a.amount,
          monthlyDeduction: a.monthlyDeduction,
          takeFrom: a.takeFrom,
          repaid: paise(a.repayments.filter((r) => r.period !== period)) / 100,
        })),
        payPots(record),
        periodEnd,
      );
      record.advanceDeducted = plan.deducted;
      record.advanceOwed = plan.owed;
    }
    record.finalPay = Math.round((record.net - record.advanceDeducted) * 100) / 100;
  }
}

/** Write down what a month being finalized takes back. Call before it is marked finalized. */
export async function recordAdvanceRepayments(period: string, periodEnd: string, records: SalaryWorkerRecord[]) {
  if (!/^\d{4}-\d{2}$/.test(period)) return;
  const already = await prisma.payrollExport.findFirst({
    where: { period, finalizedAt: { not: null }, status: 'finalized' },
  });
  // Re-exporting a finalized month keeps what it recorded
  if (already) return;

  const advances = await prisma.advance.findMany({ include: { repayments: true, worker: true } });
  const rows = records.flatMap((record) => {
    if (!record.advanceDeducted) return [];
    return planRecovery(
      advances
        .filter((a) => a.worker.employeeCode === record.employeeCode)
        .map((a) => ({
          id: a.id,
          date: a.date,
          amount: a.amount,
          monthlyDeduction: a.monthlyDeduction,
          takeFrom: a.takeFrom,
          repaid: a.repayments.filter((r) => r.period !== period).reduce((s, r) => s + r.amount, 0),
        })),
      payPots(record),
      periodEnd,
    ).lines.map((l) => ({ ...l, period }));
  });
  await prisma.$transaction(async (tx) => {
    await tx.advanceRepayment.deleteMany({ where: { period } });
    await tx.advanceRepayment.createMany({ data: rows });
  });
}

/** Find an active finalized payroll export covering a workDate. */
export async function findFinalizedExportCovering(workDate: string) {
  const exports = await prisma.payrollExport.findMany({
    where: {
      finalizedAt: { not: null },
      status: 'finalized',
    },
    orderBy: { generatedAt: 'desc' },
  });

  for (const row of exports) {
    const bounds = parsePeriodLabelBounds(row.period);
    if (bounds && workDate >= bounds.from && workDate <= bounds.to) {
      return row;
    }
  }
  return null;
}

export function parsePeriodLabelBounds(period: string): { from: string; to: string } | null {
  const monthMatch = period.match(/^(\d{4})-(\d{2})$/);
  if (monthMatch) {
    const y = Number(monthMatch[1]);
    const m = Number(monthMatch[2]);
    return {
      from: `${y}-${pad2(m)}-01`,
      to: `${y}-${pad2(m)}-${pad2(daysInMonth(y, m))}`,
    };
  }
  const rangeMatch = period.match(/^(\d{4}-\d{2}-\d{2})(?:_to_| to )(\d{4}-\d{2}-\d{2})$/);
  if (rangeMatch) return { from: rangeMatch[1], to: rangeMatch[2] };
  return null;
}

export async function assertWorkDateEditable(workDate: string): Promise<void> {
  const locked = await findFinalizedExportCovering(workDate);
  if (locked) {
    const err = new Error(
      `Payroll period ${locked.period} is finalized. Unfinalize it before changing wages or overrides.`,
    ) as Error & { status?: number; code?: string };
    err.status = 409;
    err.code = 'PAYROLL_FINALIZED';
    throw err;
  }
}
