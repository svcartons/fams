/**
 * POST /api/pilot   a factory asks for a pilot on the public website
 * Kept in the main database, outside every company's data, and emailed to the owner.
 */
import { Request, Response, Router } from 'express';
import { ownerDatabase } from '../db';
import { emailConfigured, sendEmail } from '../utils/email';
import { logger } from '../utils/logger';
import { limiter } from './limiter';

export const WORKER_BANDS = ['Up to 25', '26 to 50', '51 to 100', '101 to 250', 'More than 250'];

/** The optional questions, by the name the form sends, with the words the owner reads. */
export const PILOT_EXTRAS: Record<string, { label: string; options: string[] }> = {
  attendance: { label: 'Attendance now', options: ['Paper register', 'Punch card', 'Fingerprint', 'Excel', 'Other'] },
  shifts: { label: 'Shifts a day', options: ['1', '2', '3 or more'] },
  pay: { label: 'Pay', options: ['Daily wage', 'Monthly salary', 'Piece rate', 'A mix'] },
  start: { label: 'Start', options: ['This month', 'Next month', 'Just looking'] },
  callTime: { label: 'Best time to call', options: ['Morning', 'Afternoon', 'Evening'] },
};

export type PilotRequest = { extras: string; key: string; name: string; mobile: string; factory: string; city: string; workers: string; note: string };

/** One line of text: a line break in a name must not reach an email subject. */
const line = (v: unknown) => (typeof v === 'string' ? v.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '');

/** The form's answers, checked. `fields` says what is wrong, field by field. */
export function readPilot(body: any): { value?: PilotRequest; fields?: Record<string, string> } {
  const value: PilotRequest = {
    key: line(body?.key),
    name: line(body?.name),
    mobile: line(body?.mobile).replace(/[\s()-]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, ''),
    factory: line(body?.factory),
    city: line(body?.city),
    workers: line(body?.workers),
    // Unknown answers are left out: an optional question must not stop a request
    extras: Object.entries(PILOT_EXTRAS)
      .filter(([name, q]) => q.options.includes(line(body?.[name])))
      .map(([name, q]) => `${q.label}: ${line(body[name])}`)
      .join('\n'),
    note: typeof body?.note === 'string' ? body.note.trim() : '',
  };
  const fields: Record<string, string> = {};
  if (!value.name || value.name.length > 80) fields.name = 'Enter your name.';
  if (!/^[6-9]\d{9}$/.test(value.mobile)) fields.mobile = 'Enter a 10 digit mobile number.';
  if (!value.factory || value.factory.length > 120) fields.factory = 'Enter the factory name.';
  if (!value.city || value.city.length > 80) fields.city = 'Enter the city or town.';
  if (!WORKER_BANDS.includes(value.workers)) fields.workers = 'Choose how many workers.';
  if (value.note.length > 1000) fields.note = 'Keep this under 1,000 characters.';
  if (!/^[\w-]{16,64}$/.test(value.key)) fields.key = 'Reload the page and try again.';
  return Object.keys(fields).length ? { fields } : { value };
}

let ready: Promise<unknown> | null = null;
async function db() {
  ready ??= ownerDatabase.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS pilot_requests (
    id SERIAL PRIMARY KEY, request_key TEXT UNIQUE NOT NULL, name TEXT NOT NULL, mobile TEXT NOT NULL,
    factory TEXT NOT NULL, city TEXT NOT NULL, workers TEXT NOT NULL, note TEXT NOT NULL, extras TEXT NOT NULL,
    called BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now())`)
    // Added later: what became of the email about it
    .then(() => ownerDatabase.$executeRawUnsafe(`ALTER TABLE pilot_requests ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''`))
    .catch((err) => {
      ready = null;
      throw err;
    });
  await ready;
  return ownerDatabase;
}

/** False when this request was already saved, such as a second try on a slow line. */
async function savePilot(p: PilotRequest): Promise<boolean> {
  const store = await db();
  const added = await store.$executeRaw`
    INSERT INTO pilot_requests (request_key, name, mobile, factory, city, workers, note, extras)
    VALUES (${p.key}, ${p.name}, ${p.mobile}, ${p.factory}, ${p.city}, ${p.workers}, ${p.note}, ${p.extras})
    ON CONFLICT (request_key) DO NOTHING`;
  return added > 0;
}

export async function listPilots() {
  const store = await db();
  return store.$queryRaw`
    SELECT id, name, mobile, factory, city, workers, note, extras, called, email, created_at AS "createdAt"
    FROM pilot_requests ORDER BY called, created_at DESC LIMIT 200`;
}

/** Kept with the request, so the owner sees it without reading the server's logs. */
async function noteEmail(key: string, result: string): Promise<void> {
  const store = await db();
  await store.$executeRaw`UPDATE pilot_requests SET email = ${result.slice(0, 300)} WHERE request_key = ${key}`;
}

export async function markCalled(id: number, called: boolean): Promise<boolean> {
  const store = await db();
  return (await store.$executeRaw`UPDATE pilot_requests SET called = ${called} WHERE id = ${id}`) > 0;
}

export function pilotEmail(p: PilotRequest): { subject: string; text: string } {
  return {
    subject: `FAMS pilot request: ${p.factory}, ${p.city}`,
    text: [
      `${p.name} from ${p.factory} in ${p.city} asked for a pilot.`,
      '', `Workers: ${p.workers}`, `Call: +91 ${p.mobile}`, `WhatsApp: https://wa.me/91${p.mobile}`,
      ...(p.extras ? ['', p.extras] : []),
      ...(p.note ? ['', 'They wrote:', p.note] : []),
      '', 'All requests are on your dashboard at /owner.',
    ].join('\n'),
  };
}

/** Not lower: many phones on one mobile network share an address. */
const perAddress = limiter(20, 60 * 60 * 1000);
/** For everyone together, so a flood can neither fill the database nor use up the day's emails. */
const everyone = limiter(100, 24 * 60 * 60 * 1000);

export const pilotIntake = Router();

pilotIntake.post('/', async (req: Request, res: Response) => {
  // People never see this box; form-filling robots tick it
  if (req.body?.website) return res.status(201).json({ ok: true });
  const { value, fields } = readPilot(req.body);
  if (!value) return res.status(400).json({ error: 'Check the form.', fields });

  const ip = req.ip || 'unknown';
  if (perAddress.blocked(ip) || everyone.blocked('all')) {
    return res.status(429).json({ error: 'Too many requests from this network. Send it by email instead.' });
  }
  perAddress.hit(ip);

  let added: boolean;
  try {
    added = await savePilot(value);
  } catch (err) {
    logger.error('pilot request not saved', { message: (err as Error)?.message });
    return res.status(503).json({ error: 'Your request could not be saved.' });
  }
  res.status(201).json({ ok: true });
  if (!added) return;
  everyone.hit('all');

  // It is saved and on the dashboard already; from here only the email can fail
  let result = 'sent';
  try {
    const to = process.env.OWNER_EMAIL?.trim();
    if (!to) throw new Error('OWNER_EMAIL is not set on the server');
    if (!emailConfigured()) throw new Error('BREVO_API_KEY is not set on the server');
    await sendEmail({ to, ...pilotEmail(value) });
    logger.info('pilot request saved and emailed');
  } catch (err) {
    result = (err as Error)?.message || 'unknown reason';
    logger.error('pilot request email not sent', { message: result });
  }
  await noteEmail(value.key, result).catch((err) => logger.warn('email result not noted', { message: (err as Error)?.message }));
});
