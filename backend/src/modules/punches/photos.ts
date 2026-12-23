/** Stores punch photos, encrypted with the biometric key. */
import prisma from '../../db';
import { encryptBiometric } from '../../utils/biometricCrypto';
import { validSnapshot } from './rules';

/** Returns the photo id, or null when there is no usable photo. Never fails the punch. */
export async function savePunchPhoto(p: {
  workerId: string;
  eventId: string | null;
  kind: 'punch' | 'refused';
  snapshot: unknown;
  takenAt: Date;
  deviceIp: string | null;
}): Promise<string | null> {
  const image = validSnapshot(p.snapshot);
  if (!image) return null;
  try {
    const row = await prisma.punchSnapshot.create({
      data: {
        workerId: p.workerId,
        eventId: p.eventId,
        kind: p.kind,
        takenAt: p.takenAt,
        deviceIp: p.deviceIp,
        image: encryptBiometric(image),
      },
    });
    return row.id;
  } catch (err) {
    console.error('[Punch Photo] Could not save photo', err);
    return null;
  }
}

/** A removed worker's face photos go with them. */
export async function deleteWorkerPhotos(workerId: string): Promise<void> {
  await prisma.punchSnapshot.deleteMany({ where: { workerId } });
  await prisma.advanceAgreement.updateMany({ where: { advance: { workerId } }, data: { image: null } });
}
