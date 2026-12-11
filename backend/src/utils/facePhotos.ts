/** The face photo saved at enrolment is encrypted in the database, and plain to the rest of the app. */
import { PrismaClient } from '@prisma/client';
import { decryptBiometric, encryptBiometric, isEncryptedBiometric } from './biometricCrypto';

export const encryptPhoto = (photo: string): string => (isEncryptedBiometric(photo) ? photo : encryptBiometric(photo));

/** Never throws: one unreadable photo must not take a whole worker list with it. */
function readPhoto(stored: string | null): string | null {
  if (!stored) return stored;
  try {
    return decryptBiometric(stored);
  } catch {
    console.error('A stored face photo could not be decrypted; check BIOMETRIC_ENCRYPTION_KEY');
    return null;
  }
}

/** Every read of a worker, nested ones too, gets the photo decrypted. */
export function withFacePhotos(client: PrismaClient): PrismaClient {
  return client.$extends({
    result: {
      worker: {
        avatarPhoto: { needs: { avatarPhoto: true }, compute: (worker) => readPhoto(worker.avatarPhoto) },
      },
    },
  }) as unknown as PrismaClient;
}

/** Encrypts photos saved before this was done. */
export async function encryptStoredFacePhotos(db: Pick<PrismaClient, 'worker'>): Promise<number> {
  const plain = await db.worker.findMany({
    where: { avatarPhoto: { not: null }, NOT: { avatarPhoto: { startsWith: 'enc:v1:' } } },
    select: { id: true, avatarPhoto: true, updatedAt: true },
  });
  for (const worker of plain) {
    if (!worker.avatarPhoto) continue;
    // updatedAt is kept: face data retention counts from it
    await db.worker.update({
      where: { id: worker.id },
      data: { avatarPhoto: encryptPhoto(worker.avatarPhoto), updatedAt: worker.updatedAt },
    });
  }
  return plain.length;
}
