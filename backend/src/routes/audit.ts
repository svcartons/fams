import { Router, Request, Response } from 'express';
import prisma, { settingKey } from '../db';

const router = Router();

/** Entries that are about one worker's money, reason and all. */
const PAY_ACTIONS = new Set(['Bonus Added', 'Bonus Removed', 'Deduction Added', 'Deduction Removed', 'Advance Added', 'Advance Removed', 'Advance Agreed', 'Advance Refused']);

/** The reason typed on the salary screen can name pay in any words, so all of it goes. The day, hours and workers stay. */
const withoutReason = (action: string, details: string) =>
  action === 'Salary Override' ? details.replace(/Reason: [\s\S]*$/, 'Reason: (hidden)')
  : action === 'Marked Present' ? details.replace(/Reason: (?:[\s\S]*(?=\. Workers: )|[\s\S]*$)/, 'Reason: (hidden)')
  : details;

/**
 * For someone the owner has hidden salaries from. Who did what to whom stays; the money does not.
 * The hashes go too: with everything else known, an amount could be guessed until the hash fits.
 * The stored entry is not touched.
 */
export const withoutPay = <T extends { action: string; details: string; hash: string | null; previousHash: string | null }>(log: T): T => ({
  ...log,
  details: PAY_ACTIONS.has(log.action) ? 'Pay details are hidden' : withoutReason(log.action, log.details).replace(/₹\s*[\d,.]*\d/g, '₹ (hidden)'),
  hash: null,
  previousHash: null,
});

// GET /api/audit - list audit logs
router.get('/', async (req: Request, res: Response) => {
  try {
    const userRole = (req as any).user?.role;
    let hidePay = false;
    if (userRole !== 'admin') {
      const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_view_audit') });
      if (setting?.value !== 'true') {
        return res.status(403).json({ error: 'Audit logs restricted to administrators.' });
      }
      const salaries = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_salary_view') });
      hidePay = salaries?.value === 'false';
    }

    const limit = parseInt(req.query.limit as string) || 100;
    const search = (req.query.search as string) ?? '';

    const logs = await prisma.auditLog.findMany({
      take: limit,
      orderBy: { createdAt: 'desc' },
      where: search
        ? {
            OR: [
              { actor: { contains: search } },
              { action: { contains: search } },
              { target: { contains: search } },
            ],
          }
        : undefined,
    });
    res.json(hidePay ? logs.map(withoutPay) : logs);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

export default router;
