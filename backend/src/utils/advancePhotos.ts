/** The photo taken when a worker answers about an advance is kept only while money is owed. */
import prisma from '../db';

export async function clearPaidAdvancePhotos(): Promise<number> {
  const rows = await prisma.advanceAgreement.findMany({
    where: { image: { not: null } },
    select: { id: true, advance: { select: { amount: true, repayments: { select: { amount: true } } } } },
  });
  const paise = (n: number) => Math.round(n * 100);
  const paid = rows.filter((r) => r.advance.repayments.reduce((s, p) => s + paise(p.amount), 0) >= paise(r.advance.amount));
  if (!paid.length) return 0;
  const { count } = await prisma.advanceAgreement.updateMany({ where: { id: { in: paid.map((r) => r.id) } }, data: { image: null } });
  return count;
}
