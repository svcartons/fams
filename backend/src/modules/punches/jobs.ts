/** Scheduled punch jobs: photo retention, forgotten check-outs and the missed check-out alert. */
import prisma from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { getSettingsMap } from '../../utils/settingsCache';
import { sendWebhookNotification } from '../../utils/notifications';
import { buildPayrollSettings } from '../../utils/payrollRules';
import { companyKey } from '../../core/tenant';
import { shiftDateFor, shiftEndAt, shiftStartAt, shiftTimes } from '../../utils/shiftTimes';
import { currentStatus, forgottenShifts, openShift } from './punchRules';
import { checkoutState } from './service';

export async function enforceSnapshotRetention(): Promise<void> {
  const settings = await getSettingsMap();
  const configured = Number(settings.snapshot_retention_days);
  const days = Number.isFinite(configured) && configured >= 1 ? configured : 60;
  const where = { takenAt: { lt: new Date(Date.now() - days * 86400000) } };

  // A punch nobody reviewed before its photo expired is accepted, and says so in the audit log
  const unreviewed = await prisma.attendanceEvent.findMany({
    where: { reviewStatus: 'pending', snapshot: { is: where } },
    include: { worker: true },
  });
  for (const event of unreviewed) {
    // A forgotten check-out cannot be cleared until the check-out is added
    if (event.reviewReasons?.split(',').includes('no_checkout') && (await checkoutState(event)).missing) continue;
    await prisma.attendanceEvent.update({ where: { id: event.id }, data: { reviewStatus: 'accepted' } });
    await writeAuditLog({
      actor: 'System',
      action: 'REVIEW_ACCEPT',
      target: event.worker.employeeCode,
      details: `accepted: photo expired unreviewed (punch at ${event.timestamp.toISOString()})`,
      ipAddress: 'System',
    });
  }
  await prisma.punchSnapshot.deleteMany({ where });
}

/** Alerts for workers whose shift is still open after it was due to end. */
export async function checkMissedPunches(now: Date = new Date()): Promise<void> {
  const settings = await getSettingsMap();
  if (settings.notif_missed_punch !== 'true') return;

  const workers = await prisma.worker.findMany({
    where: { isActive: true },
    include: {
      shift: true,
      attendanceEvents: {
        where: { timestamp: { gte: new Date(now.getTime() - 48 * 60 * 60 * 1000), lte: now } },
        orderBy: { timestamp: 'asc' },
      },
    },
  });

  const late = new Map<string, { name: string; endTime: string; count: number }>();
  for (const w of workers) {
    const open = openShift(w.attendanceEvents, now, w.shift);
    if (!open || now <= shiftEndAt(open.workDate, open.times)) continue;
    const name = w.shift?.name ?? 'No shift';
    const key = `${name} ${open.times.endTime}`;
    const entry = late.get(key) ?? { name, endTime: open.times.endTime, count: 0 };
    entry.count += 1;
    late.set(key, entry);
  }

  for (const shift of late.values()) {
    await sendWebhookNotification(
      'notif_missed_punch',
      `⏰ **Missed Punch Alert**\n${shift.count} worker(s) still checked in after shift \`${shift.name}\` ended at ${shift.endTime}.`,
    );
  }
}

/** Late arrivals get this long before a shift counts as short; after the second time it is old news. */
const SHORT_FROM_MS = 30 * 60 * 1000;
const SHORT_UNTIL_MS = 2 * 60 * 60 * 1000;
const alreadyShort = new Set<string>();

/** One alert per shift per day when, half an hour in, too few of the workers it needs have come. */
export async function checkShortShifts(now: Date = new Date()): Promise<void> {
  const settings = await getSettingsMap();
  if (settings.notif_low_capacity !== 'true') return;
  const pct = Number(settings.notif_capacity_pct) || 80;
  const { weeklyOffDays, holidays } = buildPayrollSettings(settings);

  const due = (await prisma.shift.findMany()).flatMap((shift) => {
    const times = shiftTimes(shift);
    const day = shiftDateFor(now, times);
    const since = now.getTime() - shiftStartAt(day, times).getTime();
    const off = holidays.includes(day) || weeklyOffDays.includes(new Date(`${day}T00:00:00Z`).getUTCDay());
    const key = `${companyKey()}:${shift.id}:${day}`;
    return shift.capacity > 0 && !off && since >= SHORT_FROM_MS && since <= SHORT_UNTIL_MS && !alreadyShort.has(key) ? [{ shift, day, key }] : [];
  });
  if (!due.length) return;

  const workers = await prisma.worker.findMany({
    where: { isActive: true, shiftId: { in: due.map((d) => d.shift.id) } },
    include: {
      attendanceEvents: {
        where: { timestamp: { gte: new Date(now.getTime() - 48 * 60 * 60 * 1000), lte: now } },
        orderBy: { timestamp: 'asc' },
      },
    },
  });
  for (const { shift, day, key } of due) {
    const present = workers.filter((w) => w.shiftId === shift.id
      && ['checked-in', 'tea-break', 'lunch-break'].includes(currentStatus(w.attendanceEvents, now, day, shift))).length;
    if ((present / shift.capacity) * 100 >= pct) continue;
    if (alreadyShort.size > 5000) alreadyShort.clear();
    alreadyShort.add(key);
    await sendWebhookNotification('notif_low_capacity', `📉 **Shift Short of Workers**\nShift \`${shift.name}\` has ${present} of ${shift.capacity} workers in.`);
  }
}

/** Puts every shift left open too long in front of a supervisor. Returns how many were newly flagged. */
export async function flagForgottenCheckouts(now: Date = new Date()): Promise<number> {
  const events = await prisma.attendanceEvent.findMany({
    where: { timestamp: { gte: new Date(now.getTime() - 7 * 86400000), lte: now } },
    orderBy: { timestamp: 'asc' },
    select: {
      id: true, workerId: true, eventType: true, timestamp: true, workDate: true, shiftStart: true, shiftEnd: true, reviewReasons: true,
      worker: { select: { shift: true } },
    },
  });
  const byWorker = new Map<string, typeof events>();
  for (const e of events) {
    const list = byWorker.get(e.workerId);
    if (list) list.push(e);
    else byWorker.set(e.workerId, [e]);
  }

  let flagged = 0;
  for (const list of byWorker.values()) {
    for (const opening of forgottenShifts(list, now, list[0].worker.shift)) {
      const reasons = opening.reviewReasons?.split(',') ?? [];
      if (reasons.includes('no_checkout')) continue;
      await prisma.attendanceEvent.update({
        where: { id: opening.id },
        data: { reviewStatus: 'pending', reviewReasons: [...reasons, 'no_checkout'].join(',') },
      });
      flagged += 1;
    }
  }
  return flagged;
}
