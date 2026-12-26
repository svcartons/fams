import { Router, Request, Response } from 'express';
import prisma, { settingKey, workerCode } from '../db';
import { getIp } from '../utils/helpers';
import { calendarDate, getTodayWorkDate, openShift } from '../modules/punches';
import { fullShiftHours, readBulkPresent } from '../utils/bulkPresent';
import { countWorkingDays } from '../utils/workingDays';
import { writeAuditLog } from '../utils/audit';
import { getSettingsMap } from '../utils/settingsCache';
import { offOn, type DayOffReason } from '../utils/dayOff';
import { buildPayrollSettings, dayRules, type PayrollSettings } from '../utils/payrollRules';
import { computeDayWork, type DayEvent } from '../utils/attendanceCalc';
import {
  assertWorkDateEditable,
  buildSalaryPeriodReport,
  resolvePeriodBounds,
} from '../utils/salaryPeriod';
import { indiaClock } from '../utils/indiaTime';

const router = Router();

async function getPayrollSettings() {
  const settings = await getSettingsMap();
  return buildPayrollSettings(settings);
}

/** `marked`: an administrator set the day's hours (for example, marked present after a power cut). */
function buildDaySummaryForWorkers(
  workers: Array<{ attendanceEvents: DayEvent[]; marked?: boolean; off?: DayOffReason | null }>,
  ps: PayrollSettings,
) {
  let complete = 0;
  let incomplete = 0;
  let absent = 0;
  let present = 0;
  // On leave or a holiday: neither present nor absent, and not expected
  let off = 0;

  for (const w of workers) {
    const day = computeDayWork(w.attendanceEvents, dayRules(ps));
    if (day.status === 'absent' && w.marked) {
      complete += 1;
      present += 1;
    } else if (day.status === 'absent' && w.off) off += 1;
    else if (day.status === 'absent') absent += 1;
    else if (day.status === 'complete') {
      complete += 1;
      present += 1;
    } else {
      incomplete += 1;
      present += 1;
    }
  }

  const total = workers.length;
  const expected = total - off;
  const attendancePct = expected > 0 ? parseFloat(((present / expected) * 100).toFixed(1)) : 0;

  return { total, complete, incomplete, absent, present, off, attendancePct };
}

// GET /api/report/daily?date=YYYY-MM-DD
router.get('/daily', async (req: Request, res: Response) => {
  try {
    const dateStr = req.query.date as string;
    const workDateStr =
      dateStr && dateStr.match(/^\d{4}-\d{2}-\d{2}$/) ? dateStr : await getTodayWorkDate();

    const settings = await getSettingsMap();
    const ps = buildPayrollSettings(settings);
    const off = await offOn(workDateStr, settings);
    const now = new Date();

    const workers = await prisma.worker.findMany({
      where: {
        OR: [
          { isActive: true },
          { attendanceEvents: { some: { workDate: workDateStr } } },
        ],
      },
      include: {
        shift: true,
        attendanceEvents: {
          where: { workDate: workDateStr },
          orderBy: { timestamp: 'asc' },
        },
        dailyOverrides: { where: { date: workDateStr } },
      },
      orderBy: { employeeCode: 'asc' },
    });

    const fmtTime = indiaClock;

    const durationStr = (ms: number) => {
      const mins = Math.floor(ms / 60000);
      const hrs = Math.floor(mins / 60);
      return `${hrs}h ${mins % 60}m`;
    };

    const records = workers.map((w) => {
      const events = w.attendanceEvents;
      const checkInEvent = events.find((e) => e.eventType === 'checked-in');
      const checkOutEvent = [...events].reverse().find((e) => e.eventType === 'checked-out');
      const teaEvent = events.find((e) => e.eventType === 'tea-break');

      // A shift may end after midnight, so nothing is cut off at the end of the day
      let totalPresenceMs = 0;
      let currentCheckIn: Date | null = null;
      let lunchStart: Date | null = null;
      const lunches: string[] = [];
      for (const e of events) {
        if (e.eventType === 'lunch-break') {
          lunchStart = e.timestamp;
        } else if (e.eventType === 'checked-in') {
          if (!currentCheckIn) currentCheckIn = e.timestamp;
          if (lunchStart) lunches.push(`${fmtTime(lunchStart)} (${Math.floor((e.timestamp.getTime() - lunchStart.getTime()) / 60000)}m)`);
          lunchStart = null;
        } else if (e.eventType === 'checked-out') {
          if (currentCheckIn) totalPresenceMs += e.timestamp.getTime() - currentCheckIn.getTime();
          currentCheckIn = null;
          if (lunchStart) lunches.push(fmtTime(lunchStart));
          lunchStart = null;
        }
      }
      if (lunchStart) lunches.push(fmtTime(lunchStart));
      if (currentCheckIn && openShift(events, now, w.shift)) totalPresenceMs += Math.max(0, now.getTime() - currentCheckIn.getTime());

      const dayWork = computeDayWork(events, dayRules(ps, w.shift), now);
      const netWorkMs = Math.round(dayWork.workedHours * 3600000);

      return {
        employeeCode: w.employeeCode,
        name: w.name,
        department: w.department,
        checkIn: checkInEvent ? fmtTime(checkInEvent.timestamp) : '-',
        teaBreak: teaEvent ? fmtTime(teaEvent.timestamp) : '-',
        lunchBreak: lunches.join(', ') || '-',
        checkOut: checkOutEvent ? fmtTime(checkOutEvent.timestamp) : '-',
        totalPresence: totalPresenceMs > 0 ? durationStr(totalPresenceMs) : '0h 0m',
        netWork: netWorkMs > 0 ? durationStr(netWorkMs) : '0h 0m',
        status: dayWork.status,
        off: dayWork.status === 'absent' ? off(w.employeeCode) : null,
        isActive: w.isActive,
        /** Hours an administrator set for the day, which pay uses instead of the punches */
        overrideHours: w.dailyOverrides[0]?.hours ?? null,
        late: dayWork.late,
        lateMinutes: dayWork.lateMinutes,
        leftEarly: dayWork.leftEarly,
        earlyMinutes: dayWork.earlyMinutes,
      };
    });

    const summary = buildDaySummaryForWorkers(
      workers.map((w) => ({ attendanceEvents: w.attendanceEvents, marked: w.dailyOverrides.length > 0, off: off(w.employeeCode) })),
      ps,
    );

    res.json({ date: workDateStr, summary, records });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate daily report' });
  }
});

// GET /api/report/month-summary?month=YYYY-MM
router.get('/month-summary', async (req: Request, res: Response) => {
  try {
    const monthStr = req.query.month as string;
    const [y, m] = monthStr
      ? monthStr.split('-').map(Number)
      : (await getTodayWorkDate()).split('-').map(Number);

    const daysInMonth = new Date(y, m, 0).getDate();
    const ps = await getPayrollSettings();

    const workers = await prisma.worker.findMany({
      where: { isActive: true },
      include: {
        attendanceEvents: {
          where: {
            workDate: {
              gte: `${y}-${String(m).padStart(2, '0')}-01`,
              lte: `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`,
            },
          },
          orderBy: { timestamp: 'asc' },
        },
        dailyOverrides: {
          where: {
            date: {
              gte: `${y}-${String(m).padStart(2, '0')}-01`,
              lte: `${y}-${String(m).padStart(2, '0')}-${String(daysInMonth).padStart(2, '0')}`,
            },
          },
          select: { date: true },
        },
        leaveDays: { where: { size: 1, date: { startsWith: `${y}-${String(m).padStart(2, '0')}-` } }, select: { date: true } },
      },
    });

    const days: Array<{
      date: string;
      total: number;
      present: number;
      complete: number;
      incomplete: number;
      absent: number;
      attendancePct: number;
    }> = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dayWorkers = workers.map((w) => ({
        attendanceEvents: w.attendanceEvents.filter((e) => e.workDate === date),
        marked: w.dailyOverrides.some((o) => o.date === date),
        off: ps.holidays.includes(date) ? ('holiday' as const) : w.leaveDays.some((l) => l.date === date) ? ('leave' as const) : null,
      }));
      const summary = buildDaySummaryForWorkers(dayWorkers, ps);
      days.push({ date, ...summary });
    }

    res.json({ month: `${y}-${String(m).padStart(2, '0')}`, days });
  } catch (err) {
    res.status(500).json({ error: 'Failed to generate month summary' });
  }
});

// GET /api/report/salary?month=YYYY-MM
router.get('/salary', async (req: Request, res: Response) => {
  try {
    const monthStr = (req.query.month as string) || undefined;
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      const settingRow = await prisma.systemSetting.findUnique({
        where: settingKey('perm_supervisor_salary_view'),
      });
      if (settingRow?.value === 'false') {
        return res.status(403).json({ error: 'Not authorized to view salary data' });
      }
    }

    const todayWorkDate = await getTodayWorkDate();
    const bounds = resolvePeriodBounds({
      month: monthStr,
      period: monthStr,
      payrollPeriod: 'monthly',
      todayWorkDate,
    });

    const report = await buildSalaryPeriodReport({
      from: bounds.from,
      to: bounds.to,
      periodLabel: bounds.label,
    });

    const finalized = await prisma.payrollExport.findFirst({
      where: {
        period: bounds.label,
        finalizedAt: { not: null },
        status: 'finalized',
      },
      orderBy: { generatedAt: 'desc' },
    });

    const ps = await getPayrollSettings();
    const workingDays = countWorkingDays(bounds.from, bounds.to, ps.weeklyOffDays, ps.holidays, calendarDate(new Date()));

    res.json({
      month: bounds.label,
      workingDays,
      from: report.from,
      to: report.to,
      currency: report.currency,
      totalPayout: report.totalPayout,
      totalTax: report.totalTax,
      totalNet: report.totalNet,
      totalAdvance: report.totalAdvance,
      totalBonus: report.totalBonus,
      totalDeductions: report.totalDeductions,
      totalFinal: report.totalFinal,
      incompleteDayCount: report.incompleteDayCount,
      finalized: !!finalized,
      finalizedAt: finalized?.finalizedAt ?? null,
      finalizedExportId: finalized?.id ?? null,
      records: report.records,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate salary report' });
  }
});

// POST /api/report/salary/override
router.post('/salary/override', async (req: Request, res: Response) => {
  const { employeeCode, date, hours, regularHours, overtimeHours, reason } = req.body;
  if (!employeeCode || !date) {
    return res.status(400).json({ error: 'Missing employeeCode or date' });
  }

  const hasSplit = regularHours !== undefined && overtimeHours !== undefined;
  const hasTotal = hours !== undefined;
  if (!hasSplit && !hasTotal) {
    return res.status(400).json({ error: 'Provide regularHours+overtimeHours or hours' });
  }

  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can manually override salary or hours.' });
    }

    await assertWorkDateEditable(String(date));

    const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode) });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });

    const reg = hasSplit ? parseFloat(regularHours) : undefined;
    const ot = hasSplit ? parseFloat(overtimeHours) : undefined;
    const totalHours = hasSplit ? (reg! + ot!) : parseFloat(hours);

    const override = await prisma.dailyOverride.upsert({
      where: { workerId_date: { workerId: worker.id, date } },
      update: {
        hours: totalHours,
        regularHours: reg ?? null,
        overtimeHours: ot ?? null,
        reason,
      },
      create: {
        workerId: worker.id,
        date,
        hours: totalHours,
        regularHours: reg ?? null,
        overtimeHours: ot ?? null,
        reason,
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'Salary Override',
        target: `${worker.name} (${worker.employeeCode})`,
        details: hasSplit
          ? `Manual override for ${date}: regular ${reg}h + OT ${ot}h. Reason: ${reason || 'N/A'}`
          : `Manual override for ${date}: ${hours} hrs. Reason: ${reason || 'N/A'}`,
        ipAddress: getIp(req),
      },
    });

    res.json(override);
  } catch (err: any) {
    if (err?.status === 409 || err?.code === 'PAYROLL_FINALIZED') {
      return res.status(409).json({ error: err.message, code: 'PAYROLL_FINALIZED' });
    }
    res.status(500).json({ error: 'Failed to save override' });
  }
});

// POST /api/report/salary/override/bulk — mark many workers present for a full shift on one day
router.post('/salary/override/bulk', async (req: Request, res: Response) => {
  if ((req as any).user?.role !== 'admin') {
    return res.status(403).json({ error: 'Only administrators can mark workers present.' });
  }
  const request = readBulkPresent(req.body, calendarDate(new Date()));
  if (!request.ok) return res.status(400).json({ error: request.error });
  const { date, employeeCodes, reason } = request;

  try {
    await assertWorkDateEditable(date);

    const workers = await prisma.worker.findMany({
      where: { employeeCode: { in: employeeCodes } },
      include: { shift: true },
    });
    const found = new Set(workers.map((w) => w.employeeCode));
    const missing = employeeCodes.filter((code) => !found.has(code));
    if (missing.length) {
      return res.status(404).json({ error: `Workers not found: ${missing.slice(0, 10).join(', ')}` });
    }

    // All or nothing: a half-marked day is harder to fix than one that failed
    await prisma.$transaction(async (tx) => {
      for (const w of workers) {
        const day = fullShiftHours(w.shift);
        await tx.dailyOverride.upsert({
          where: { workerId_date: { workerId: w.id, date } },
          update: { ...day, reason },
          create: { workerId: w.id, date, ...day, reason },
        });
      }
    }, { timeout: 30_000 });

    const names = workers.map((w) => `${w.name} (${w.employeeCode})`);
    await writeAuditLog({
      actor: (req as any).user?.username || 'Admin',
      action: 'Marked Present',
      target: `${workers.length} worker${workers.length === 1 ? '' : 's'} on ${date}`,
      details: `Full shift, no overtime, for ${date}. Reason: ${reason}. Workers: ${names.join(', ')}`.slice(0, 4000),
      ipAddress: getIp(req),
    });

    res.json({ date, marked: workers.length });
  } catch (err: any) {
    if (err?.status === 409 || err?.code === 'PAYROLL_FINALIZED') {
      return res.status(409).json({ error: err.message, code: 'PAYROLL_FINALIZED' });
    }
    res.status(500).json({ error: 'Failed to mark workers present' });
  }
});

// DELETE /api/report/salary/override — clear a day override
router.delete('/salary/override', async (req: Request, res: Response) => {
  const { employeeCode, date } = req.body || {};
  if (!employeeCode || !date) {
    return res.status(400).json({ error: 'Missing employeeCode or date' });
  }

  try {
    const userRole = (req as any).user?.role;
    if (userRole !== 'admin') {
      return res.status(403).json({ error: 'Only administrators can clear salary overrides.' });
    }

    await assertWorkDateEditable(String(date));

    const worker = await prisma.worker.findUnique({ where: workerCode(employeeCode) });
    if (!worker) return res.status(404).json({ error: 'Worker not found' });

    await prisma.dailyOverride.deleteMany({
      where: { workerId: worker.id, date: String(date) },
    });

    await prisma.auditLog.create({
      data: {
        actor: (req as any).user?.username || 'Admin',
        action: 'Salary Override Cleared',
        target: `${worker.name} (${worker.employeeCode})`,
        details: `Cleared override for ${date}`,
        ipAddress: getIp(req),
      },
    });

    res.json({ message: 'Override cleared' });
  } catch (err: any) {
    if (err?.status === 409 || err?.code === 'PAYROLL_FINALIZED') {
      return res.status(409).json({ error: err.message, code: 'PAYROLL_FINALIZED' });
    }
    res.status(500).json({ error: 'Failed to clear override' });
  }
});

export default router;
