/** Scheduled punch jobs: photo retention, forgotten check-outs and the missed check-out alert. */
import prisma from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { getSettingsMap } from '../../utils/settingsCache';
import { sendWebhookNotification } from '../../utils/notifications';
import { forgottenShifts, openShift, shiftEndAt } from './punchRules';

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
    where: { isActive: true, shiftId: { not: null } },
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
    const open = openShift(w.attendanceEvents, now);
    if (!open || !w.shift || now <= shiftEndAt(open.workDate, w.shift)) continue;
    const entry = late.get(w.shift.id) ?? { name: w.shift.name, endTime: w.shift.endTime, count: 0 };
    entry.count += 1;
    late.set(w.shift.id, entry);
  }

  for (const shift of late.values()) {
    await sendWebhookNotification(
      'notif_missed_punch',
      `⏰ **Missed Punch Alert**\n${shift.count} worker(s) still checked in after shift \`${shift.name}\` ended at ${shift.endTime}.`,
    );
  }
}

/** Puts every shift left open too long in front of a supervisor. Returns how many were newly flagged. */
export async function flagForgottenCheckouts(now: Date = new Date()): Promise<number> {
  const events = await prisma.attendanceEvent.findMany({
    where: { timestamp: { gte: new Date(now.getTime() - 7 * 86400000), lte: now } },
    orderBy: { timestamp: 'asc' },
    select: { id: true, workerId: true, eventType: true, timestamp: true, workDate: true, reviewReasons: true },
  });
  const byWorker = new Map<string, typeof events>();
  for (const e of events) {
    const list = byWorker.get(e.workerId);
    if (list) list.push(e);
    else byWorker.set(e.workerId, [e]);
  }

  let flagged = 0;
  for (const list of byWorker.values()) {
    for (const opening of forgottenShifts(list, now)) {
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
