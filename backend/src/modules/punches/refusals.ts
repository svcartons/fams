/** A live check the kiosk gave up on: keep the photo, log it and alert. */
import prisma, { workerCode } from '../../db';
import { companyKey } from '../../core/tenant';
import { writeAuditLog } from '../../utils/audit';
import { sendWebhookNotification } from '../../utils/notifications';
import { savePunchPhoto } from './photos';
import { AlertLimiter } from './rules';

const alertLimiter = new AlertLimiter();

/** Returns false when the worker is unknown. */
export async function recordRefusedPunch(p: {
  employeeCode: string;
  reason: string;
  snapshot: unknown;
  occurredAt: Date;
  actor: string;
  ipAddress: string;
}): Promise<boolean> {
  const worker = await prisma.worker.findUnique({ where: workerCode(p.employeeCode) });
  if (!worker) return false;
  const snapshotId = await savePunchPhoto({
    workerId: worker.id, eventId: null, kind: 'refused', snapshot: p.snapshot, takenAt: p.occurredAt, deviceIp: p.ipAddress,
  });
  await writeAuditLog({
    actor: p.actor,
    action: 'LIVENESS_FAILED',
    target: p.employeeCode,
    details: JSON.stringify({ reason: p.reason, snapshotId, occurredAt: p.occurredAt.toISOString() }),
    ipAddress: p.ipAddress,
  });
  if (alertLimiter.allow(`${companyKey()}:${p.employeeCode}`)) {
    sendWebhookNotification(
      'notif_spoof_attempt',
      `🚫 **Failed live check**\nThe kiosk refused a punch for \`${worker.name}\` (${worker.employeeCode}). See Punch review.`,
    ).catch(() => {});
  }
  return true;
}
