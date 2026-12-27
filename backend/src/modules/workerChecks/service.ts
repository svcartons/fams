import { randomUUID } from 'crypto';
import prisma, { companyId } from '../../db';
import type { CheckInput } from './rules';

const forWorker = (workerId: string) => ({ companyId_workerId: { companyId: companyId(), workerId } });

export function saveCheck(workerId: string, input: CheckInput, by: string) {
  const now = new Date();
  const data = {
    ...(input.adult && { adult: true }),
    ...(input.agreedOn && { agreedOn: input.agreedOn, agreedBy: by, agreedAt: now }),
    ...(input.idType && { idType: input.idType, idCheckedBy: by, idCheckedAt: now }),
  };
  return prisma.workerCheck.upsert({ where: forWorker(workerId), create: { id: randomUUID(), workerId, ...data }, update: data, select: SHOWN });
}

/** A face may be saved only for a worker who agreed and is 18 or older. */
export async function mayScanFace(workerId: string): Promise<boolean> {
  const check = await prisma.workerCheck.findUnique({ where: forWorker(workerId) });
  return !!check?.agreedOn && check.adult;
}

export const SHOWN = { agreedOn: true, agreedBy: true, adult: true, idType: true, idCheckedBy: true, idCheckedAt: true } as const;
export const CONSENT_NEEDED = { error: 'First record that the worker agreed to face scanning and is 18 or older. Refresh the page if you do not see where.', code: 'CONSENT_NEEDED' };
