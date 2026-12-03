/** Deletes punch photos past their retention period. */
import prisma from '../../db';
import { writeAuditLog } from '../../utils/audit';
import { getSettingsMap } from '../../utils/settingsCache';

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
