import { Router, Request, Response } from 'express';
import prisma from '../db';
import { currentStatus, getTodayWorkDate, statusEventsWhere } from '../modules/punches';
import { computeDayWork } from '../utils/attendanceCalc';
import { buildPayrollSettings, dayRules } from '../utils/payrollRules';
import { sendWebhookNotification } from '../utils/notifications';
import { indiaClock12, trendPeriods } from '../utils/indiaTime';

const router = Router();

// GET /api/dashboard - aggregated KPI data (today's work day only)
router.get('/', async (_req: Request, res: Response) => {
  try {
    const todayWorkDate = await getTodayWorkDate();

    const [workers, recentActivity, pendingCorrections, settingRows, shifts, attendanceEventCount] = await Promise.all([
      prisma.worker.findMany({
        where: { isActive: true },
        include: {
          shift: true,
          attendanceEvents: {
            where: statusEventsWhere(todayWorkDate),
            orderBy: { timestamp: 'asc' },
          },
        },
      }),
      prisma.attendanceEvent.findMany({
        where: { workDate: todayWorkDate },
        take: 10,
        orderBy: { timestamp: 'desc' },
        include: { worker: true },
      }),
      prisma.manualCorrection.count({
        where: { status: 'pending' },
      }),
      prisma.systemSetting.findMany(),
      prisma.shift.findMany({
        include: {
          workers: {
            where: { isActive: true },
            include: {
              attendanceEvents: {
                where: statusEventsWhere(todayWorkDate),
                orderBy: { timestamp: 'asc' },
              },
            },
          },
        },
      }),
      prisma.attendanceEvent.count(),
    ]);

    const total = workers.length;
    const statusMap: Record<string, number> = {
      'checked-in': 0,
      'tea-break': 0,
      'lunch-break': 0,
      'checked-out': 0,
      absent: 0,
    };

    const payrollSettings = buildPayrollSettings(
      Object.fromEntries(settingRows.map((r: any) => [r.key, r.value])),
    );
    const missedPunchWorkers: Array<{ employeeCode: string; name: string }> = [];

    const settingsMap = Object.fromEntries(settingRows.map((r: any) => [r.key, r.value]));
    const breakAlertMins = Number(settingsMap.breakOvertimeAlert ?? 20);
    const now = new Date();

    const breakWorkers: typeof workers = [];

    for (const w of workers) {
      const status = currentStatus(w.attendanceEvents, now, todayWorkDate, w.shift);
      const todayEvents = w.attendanceEvents.filter((e) => e.workDate === todayWorkDate);
      statusMap[status] = (statusMap[status] ?? 0) + 1;

      const dayWork = computeDayWork(todayEvents, dayRules(payrollSettings, w.shift));
      if (dayWork.status === 'incomplete') {
        missedPunchWorkers.push({ employeeCode: w.employeeCode, name: w.name });
      }

      const latest = w.attendanceEvents[w.attendanceEvents.length - 1];
      if (latest && ['tea-break', 'lunch-break'].includes(status)) {
        const diffMs = now.getTime() - new Date(latest.timestamp).getTime();
        if (diffMs > breakAlertMins * 60 * 1000) {
          breakWorkers.push(w);
        }
      }
    }

    const kpi = {
      total,
      present: statusMap['checked-in'],
      absent: statusMap['absent'],
      onBreak: (statusMap['tea-break'] ?? 0) + (statusMap['lunch-break'] ?? 0),
      checkedOut: statusMap['checked-out'],
      missedPunchCount: missedPunchWorkers.length,
      workDate: todayWorkDate,
    };

    const alerts = [];
    if (missedPunchWorkers.length > 0) {
      alerts.push({
        type: 'warning',
        message: `${missedPunchWorkers.length} worker(s) missed punch out today`,
      });
    }
    if (pendingCorrections > 0) {
      alerts.push({ type: 'warning', message: `${pendingCorrections} manual correction(s) pending approval` });
    }
    if (breakWorkers.length > 0) {
      alerts.push({ type: 'warning', message: `${breakWorkers.length} worker(s) on break > ${breakAlertMins} minutes` });
    }

    const capacityPct = Number(settingsMap.shiftCapacityAlertPct ?? 80);
    const capacityAlertsOn = settingsMap.shiftCapacityAlerts === 'true';
    for (const s of shifts) {
      const present = s.workers.filter((w: any) => {
        const st = currentStatus(w.attendanceEvents, now, todayWorkDate, s);
        return st === 'checked-in' || st === 'tea-break' || st === 'lunch-break';
      }).length;
      const pct = s.capacity > 0 ? Math.round((present / s.capacity) * 100) : 0;
      if (capacityAlertsOn && pct >= capacityPct) {
        alerts.push({
          type: pct >= 100 ? 'error' : 'warning',
          message: `Shift "${s.name}" at ${pct}% capacity (${present}/${s.capacity})`,
        });
      }
      if (settingsMap.notif_low_capacity === 'true' && pct >= Number(settingsMap.notif_capacity_pct ?? 80)) {
        sendWebhookNotification(
          'notif_low_capacity',
          `📉 **Low Capacity**\nShift \`${s.name}\` is at ${pct}% (${present}/${s.capacity} workers).`,
        ).catch(() => {});
      }
    }
    const STORAGE_ALERT_THRESHOLD = 50000;
    if (attendanceEventCount > STORAGE_ALERT_THRESHOLD) {
      alerts.push({
        type: 'warning',
        message: `Database has ${attendanceEventCount.toLocaleString()} attendance records. Consider archiving old data to free storage.`,
      });
    }

    const shiftData = shifts.map((s: any) => {
      const present = s.workers.filter((w: any) => {
        const st = currentStatus(w.attendanceEvents, now, todayWorkDate, s);
        return st === 'checked-in' || st === 'tea-break' || st === 'lunch-break';
      }).length;
      return {
        name: s.name,
        startTime: s.startTime,
        endTime: s.endTime,
        present,
        capacity: s.capacity,
      };
    });

    // What a new company still has to do
    const faces = await prisma.worker.count({ where: { isActive: true, faceDescriptor: { not: null } } });

    res.json({
      setup: { hasWorkers: total > 0, hasFaces: faces > 0, hasScans: attendanceEventCount > 0 },
      kpi,
      alerts,
      missedPunchWorkers,
      shifts: shiftData,
      recentActivity: recentActivity.map((e: any) => ({
        time: indiaClock12(e.timestamp),
        worker: `${e.worker.name}${!e.worker.isActive ? ' (Inactive)' : ''}`,
        action: e.eventType.replace(/-/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase()),
        type: e.method,
        avatarPhoto: e.worker.avatarPhoto,
      })),
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch dashboard data' });
  }
});

// GET /api/dashboard/trend - historical attendance rate
router.get('/trend', async (req: Request, res: Response) => {
  try {
    const range = (req.query.range as string) || 'day';
    const workersCount = await prisma.worker.count({ where: { isActive: true } });

    if (range !== 'day' && range !== 'month' && range !== 'year') {
      return res.json([]);
    }

    // Counted by work date, so days, months and years change over at Indian midnight
    const periods = trendPeriods(range, await getTodayWorkDate());
    const presences = await Promise.all(
      periods.map(({ from, to }) =>
        prisma.attendanceEvent.groupBy({
          by: ['workerId', 'workDate'],
          where: { eventType: 'checked-in', workDate: { gte: from, lte: to } },
        }),
      ),
    );

    return res.json(
      periods.map(({ label, days }, i) => {
        // Over more than a day, the figure is the average number present
        const present = range === 'day' ? presences[i].length : Math.round(presences[i].length / days);
        return { date: label, present, absent: Math.max(0, workersCount - present) };
      }),
    );
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch trend data' });
  }
});

export default router;
