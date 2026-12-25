/**
 * POST /api/reports      the app, a kiosk or a person reports a problem
 * /api/owner/*           the owner's private dashboard, off unless OWNER_PASSWORD is set
 * These run before any company is chosen, so a broken company can still report.
 */
import { createHash, timingSafeEqual } from 'crypto';
import express, { NextFunction, Request, Response, Router } from 'express';
import jwt from 'jsonwebtoken';
import { companyById } from '../core/registry';
import { sessionSecret, verifySession } from '../core/session';
import { BadBackup, readBackup, restoreBackup } from '../modules/backup';
import { logger } from '../utils/logger';
import { getBearerToken, getRequestToken } from '../utils/requestToken';
import { limiter } from './limiter';
import { listPilots, markCalled } from './pilots';
import { normalisePath } from './scrub';
import { listReports, saveReport, Severity, STATUSES, updateReport } from './store';

const serverVersion = () => (process.env.RENDER_GIT_COMMIT || 'dev').slice(0, 7);

/** Who sent it, taken from the token and never from what the sender says. */
export function sender(req: Request): { company: number | null; user: string; signedIn: boolean } {
  const token = getRequestToken(req);
  const kiosk = /^fams-kiosk-(?:(\d+)\.)?/.exec(token ?? '');
  if (kiosk) return { company: Number(kiosk[1] ?? 1), user: 'kiosk', signedIn: false };
  if (token) {
    try {
      const claims = verifySession(token);
      return { company: Number(claims.company ?? 1), user: `${claims.role} ${String(claims.id).slice(0, 8)}`, signedIn: true };
    } catch {
      /* expired or made up */
    }
  }
  return { company: null, user: 'not signed in', signedIn: false };
}

const reportsPerIp = limiter(60, 10 * 60 * 1000);
const wrongPasswords = limiter(5, 15 * 60 * 1000);

/** Screens where a fault stops people punching or signing in */
const criticalScreen = /^\/(kiosk|login)\b|^(GET|POST) \/api\/(auth|attendance)\b/;

export const intake = Router();

intake.post('/', async (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (reportsPerIp.blocked(ip)) return res.sendStatus(429);
  reportsPerIp.hit(ip);
  const body = req.body ?? {};
  const who = sender(req);
  const person = body.kind === 'person';
  if (person && !who.signedIn) return res.sendStatus(403);
  if (!body.message) return res.sendStatus(400);
  const screen = normalisePath(String(body.screen ?? ''));
  const severity: Severity = person ? 'medium' : body.crash || criticalScreen.test(screen) ? 'high' : 'medium';
  res.sendStatus(204);
  await saveReport({
    source: person ? 'person' : 'app',
    severity,
    company: who.company,
    user: who.user,
    device: [body.deviceName, body.device, body.size, body.online === false ? 'offline' : ''].filter(Boolean).join(' | '),
    version: String(body.version ?? ''),
    screen,
    message: String(body.message),
    detail: String(body.detail ?? ''),
  });
});

/** Records every request this server fails, whichever company it was for. */
export function captureFailures(req: Request, res: Response, next: NextFunction) {
  res.on('finish', () => {
    const path = (req.originalUrl || req.url).split('?')[0];
    if (res.statusCode < 500 || /^\/api\/(health|reports|owner)\b/.test(path)) return;
    const who = sender(req);
    const screen = `${req.method} ${normalisePath(path)}`;
    void saveReport({
      source: 'server',
      severity: criticalScreen.test(screen) ? 'high' : 'medium',
      company: who.company,
      user: who.user,
      device: String(req.headers['user-agent'] ?? ''),
      version: serverVersion(),
      screen,
      message: `Request failed with ${res.statusCode}`,
      detail: 'See the Render logs around the time it was last seen.',
    });
  });
  next();
}

export function reportServerFault(message: string, detail?: string): void {
  void saveReport({
    source: 'server', severity: 'high', company: null, user: 'server', device: 'server',
    version: serverVersion(), screen: 'server', message, detail,
  });
}

const ownerPassword = () => {
  const value = process.env.OWNER_PASSWORD ?? '';
  return value.length >= 12 ? value : null;
};
// Its own key: a company's session can never open the dashboard, nor the reverse.
// Changing the password signs the owner out everywhere.
const ownerKey = () => `${sessionSecret()}:owner:${ownerPassword()}`;
const digest = (value: string) => createHash('sha256').update(value).digest();

export const owner = Router();

owner.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!ownerPassword()) return res.status(404).json({ error: 'The owner dashboard is not set up' });
  next();
});

owner.post('/login', (req: Request, res: Response) => {
  const ip = req.ip || 'unknown';
  if (wrongPasswords.blocked(ip)) return res.status(429).json({ error: 'Too many wrong passwords. Wait 15 minutes.' });
  if (!timingSafeEqual(digest(String(req.body?.password ?? '')), digest(ownerPassword()!))) {
    wrongPasswords.hit(ip);
    return res.status(401).json({ error: 'Wrong password' });
  }
  res.json({ token: jwt.sign({ owner: true }, ownerKey(), { expiresIn: '12h' }) });
});

owner.use((req, res, next) => {
  try {
    if ((jwt.verify(getBearerToken(req) ?? '', ownerKey()) as jwt.JwtPayload).owner === true) return next();
  } catch {
    /* fall through */
  }
  res.status(401).json({ error: 'Sign in again' });
});

const isStatus = (value: unknown): value is string => STATUSES.includes(value as (typeof STATUSES)[number]);

owner.get('/reports', async (req: Request, res: Response) => {
  try {
    res.json(await listReports(isStatus(req.query.status) ? req.query.status : undefined));
  } catch {
    res.status(500).json({ error: 'Could not load reports' });
  }
});

owner.patch('/reports/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const { status, ownerNote } = req.body ?? {};
  if (!Number.isInteger(id) || (status !== undefined && !isStatus(status))) {
    return res.status(400).json({ error: 'Bad request' });
  }
  try {
    const found = await updateReport(id, status, typeof ownerNote === 'string' ? ownerNote.slice(0, 1000) : undefined);
    res.status(found ? 200 : 404).json({ ok: found });
  } catch {
    res.status(500).json({ error: 'Could not save' });
  }
});

owner.get('/pilots', async (_req: Request, res: Response) => {
  try {
    res.json({ pilots: await listPilots() });
  } catch {
    res.status(500).json({ error: 'Could not load pilot requests' });
  }
});

owner.patch('/pilots/:id', async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || typeof req.body?.called !== 'boolean') return res.status(400).json({ error: 'Bad request' });
  try {
    const found = await markCalled(id, req.body.called);
    res.status(found ? 200 : 404).json({ ok: found });
  } catch {
    res.status(500).json({ error: 'Could not save' });
  }
});

const backupFile = express.raw({ type: 'application/octet-stream', limit: '60mb' });
let restoring = false;

/** Reads a company's backup file. Nothing is changed unless `?company=` names the company it goes back to. */
owner.post('/restore', backupFile, async (req: Request, res: Response) => {
  if (!Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Choose a backup file' });
  if (restoring) return res.status(429).json({ error: 'A restore is already running' });
  restoring = true;
  try {
    const { zipped, summary } = await readBackup(req.body);
    const target = await companyById(summary.company);
    if (!target) return res.status(400).json({ error: `Company ${summary.company} (${summary.name}) does not exist here` });
    if (req.query.company === undefined) return res.json({ ...summary, currentName: target.name });
    if (Number(req.query.company) !== target.id) return res.status(400).json({ error: 'That file belongs to another company' });
    await restoreBackup(zipped, target.id);
    logger.warn('company restored from backup', { company: target.id, from: summary.createdAt });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof BadBackup) return res.status(400).json({ error: err.message });
    logger.error('restore failed', { message: (err as Error)?.message });
    res.status(500).json({ error: 'The restore did not work. Nothing was changed.' });
  } finally {
    restoring = false;
  }
});
