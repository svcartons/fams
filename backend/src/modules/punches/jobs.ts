/** Scheduled punch jobs: photo retention and the missed check-out alert. */
import prisma from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { getSettingsMap } from '../../utils/settingsCache';
import { sendWebhookNotification } from '../../utils/notifications';
import { getTodayWorkDate } from './rollover';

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

/** Check shifts past end time without check-out — fire missed punch alerts. */
export async function checkMissedPunches(): Promise<void> {
  const settings = await getSettingsMap();
  if (settings.notif_missed_punch !== 'true') return;

  const now = new Date();
  const currentTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const shifts = await prisma.shift.findMany();
  const activeShift = shifts.find((s) => s.endTime <= currentTime && s.startTime <= currentTime);
  if (!activeShift) return;

  const workDate = await getTodayWorkDate();
  const openWorkers = await prisma.worker.findMany({
    where: { isActive: true, shiftId: activeShift.id },
    include: {
      attendanceEvents: { where: { workDate }, orderBy: { timestamp: 'desc' }, take: 1 },
    },
  });

  const missed = openWorkers.filter((w) => {
    const last = w.attendanceEvents[0];
    return last && ['checked-in', 'tea-break', 'lunch-break'].includes(last.eventType);
  });

  if (missed.length > 0) {
    await sendWebhookNotification(
      'notif_missed_punch',
      `⏰ **Missed Punch Alert**\n${missed.length} worker(s) still checked in after shift \`${activeShift.name}\` ended at ${activeShift.endTime}.`,
    );
  }
}
