/** GET /api/payslips?month=2027-01, and PUT /factory for the name and address printed on them. */
import { NextFunction, Request, Response, Router } from 'express';
import { requireAdmin } from '../../middleware/authMiddleware';
import { getIp } from '../../utils/helpers';
import { logger } from '../../utils/logger';
import { getSettingsMap } from '../../utils/settingsCache';
import { readFactory } from './rules';
import { payslipsFor, saveFactory } from './service';

const router = Router();

// The same rule as the Salary page: admins, and supervisors unless the owner has hidden salaries
router.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
    const role = (req as any).user?.role;
    if (role === 'admin' || (role === 'supervisor' && (await getSettingsMap(true)).perm_supervisor_salary_view !== 'false')) {
      res.setHeader('Cache-Control', 'no-store');
      return next();
    }
    res.status(403).json({ error: 'You do not have permission to see payslips.' });
  } catch (err) {
    next(err);
  }
});

router.get('/', async (req, res) => {
  const month = String(req.query.month ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({ error: 'Pick a month' });
  try {
    res.json(await payslipsFor(month));
  } catch (err) {
    logger.error('payslips failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not load the payslips' });
  }
});

router.put('/factory', requireAdmin, async (req, res) => {
  const details = readFactory(req.body);
  if (!details) return res.status(400).json({ error: 'Enter the factory name (up to 80 letters) and an address up to 160 letters' });
  try {
    await saveFactory(details, { name: (req as any).user.username, ipAddress: getIp(req) });
    res.json(details);
  } catch (err) {
    logger.error('payslip details failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Could not save' });
  }
});

export default router;
