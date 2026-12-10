/** A company signs itself up. Anyone can reach this, so it is limited. */
import { Router, Request, Response } from 'express';
import { createCompany, UsernameTaken } from '../core/createCompany';
import { companyForUsername, createRegistryTables, listCompanies } from '../core/registry';
import { isMultiCompany } from '../core/tenant';
import { getIp } from '../utils/helpers';
import { logger } from '../utils/logger';
import { readSignup } from '../utils/signupInput';

const router = Router();

const DAY_MS = 24 * 60 * 60 * 1000;
const perDay = () => Number(process.env.SIGNUP_DAILY_LIMIT) || 3;
const maxCompanies = () => Number(process.env.MAX_COMPANIES) || 50;
const made = new Map<string, { count: number; resetAt: number }>();
/** Making a database is heavy work, so one at a time. */
let busy = false;

/** Needs several companies on, and the one already using FAMS set up as the first. */
export async function signupOpen(): Promise<boolean> {
  if (!isMultiCompany() || process.env.SIGNUP === 'off') return false;
  try {
    return (await listCompanies()).some((c) => c.isFirst && c.status === 'active');
  } catch {
    return false;
  }
}

router.post('/', async (req: Request, res: Response) => {
  if (!(await signupOpen())) return res.status(403).json({ error: 'Sign-up is not open.' });
  const { value, error } = readSignup(req.body);
  if (!value) return res.status(400).json({ error });

  const ip = getIp(req);
  const recent = made.get(ip);
  const count = recent && recent.resetAt > Date.now() ? recent.count : 0;
  if (count >= perDay()) return res.status(429).json({ error: 'Too many sign-ups from this network today. Try again tomorrow.' });
  if (busy) return res.status(429).json({ error: 'Another company is being set up. Try again in a minute.' });

  busy = true;
  try {
    await createRegistryTables();
    if ((await listCompanies()).length >= maxCompanies()) {
      return res.status(403).json({ error: 'Sign-up is full at the moment. Contact the FAMS owner.' });
    }
    if (await companyForUsername(value.username)) {
      return res.status(409).json({ error: 'That username is taken. Choose another.' });
    }
    const id = await createCompany({
      name: value.companyName,
      username: value.username,
      password: value.password,
      adminName: value.adminName,
      contact: { name: value.adminName, mobile: value.mobile },
      shifts: value.shifts,
      settings: value.settings,
      hasSeenOnboarding: true,
      answers: value.answers,
    });
    made.set(ip, { count: count + 1, resetAt: count ? recent!.resetAt : Date.now() + DAY_MS });
    logger.info('company signed up', { company: id });
    res.status(201).json({ message: 'Your company is ready.' });
  } catch (err) {
    if (err instanceof UsernameTaken) return res.status(409).json({ error: 'That username is taken. Choose another.' });
    logger.error('sign-up failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'Your company could not be set up. Try again.' });
  } finally {
    busy = false;
  }
});

export default router;
