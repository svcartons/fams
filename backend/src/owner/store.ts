/**
 * Error reports for the software's owner. One table, outside every company's data:
 * in the registry database with several companies, in the main one otherwise.
 */
import { createHash, randomUUID } from 'crypto';
import nodemailer from 'nodemailer';
import { Prisma, PrismaClient } from '@prisma/client';
import { isMultiCompany } from '../core/tenant';
import { logger } from '../utils/logger';
import { scrub } from './scrub';

export type Severity = 'high' | 'medium' | 'low';
export const STATUSES = ['new', 'looking', 'fixed'] as const;

export type NewReport = {
  source: 'app' | 'server' | 'person';
  severity: Severity;
  company: number | null;
  user: string;
  device: string;
  version: string;
  screen: string;
  message: string;
  detail?: string;
};

const MAX_ROWS = 2000;
const MAX_EMAILS_PER_HOUR = 10;

let client: PrismaClient | null = null;
let ready: Promise<unknown> | null = null;

async function db(): Promise<PrismaClient> {
  if (!client) {
    const url = new URL(process.env.REGISTRY_DATABASE_URL || process.env.DATABASE_URL || '');
    url.searchParams.set('connection_limit', '1');
    client = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  }
  ready ??= client.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS error_reports (
    id SERIAL PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, source TEXT NOT NULL, severity TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new', company INT, user_label TEXT NOT NULL, device TEXT NOT NULL,
    version TEXT NOT NULL, screen TEXT NOT NULL, message TEXT NOT NULL, detail TEXT NOT NULL,
    owner_note TEXT NOT NULL DEFAULT '', count INT NOT NULL DEFAULT 1,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen TIMESTAMPTZ NOT NULL DEFAULT now())`)
    .catch((err) => {
      ready = null;
      throw err;
    });
  await ready;
  return client;
}

/** The same fault in the same place is one report. What a person writes is always its own. */
function fingerprint(r: NewReport): string {
  if (r.source === 'person') return randomUUID();
  const shape = [r.source, r.company ?? '', r.screen, r.message.replace(/\d+/g, '#')].join('|');
  return createHash('sha1').update(shape).digest('hex');
}

/** Saves a report. Never throws: reporting a fault must not cause another. */
export async function saveReport(input: NewReport): Promise<void> {
  try {
    const r = {
      ...input,
      user: scrub(input.user, 60),
      device: scrub(input.device, 200),
      version: scrub(input.version, 20),
      screen: scrub(input.screen, 120),
      message: scrub(input.message, 500),
      detail: scrub(input.detail, 2000),
    };
    const key = fingerprint(r);
    const store = await db();
    const [saved] = await store.$queryRaw<{ id: number; previous: string | null }[]>`
      WITH old AS (SELECT status FROM error_reports WHERE fingerprint = ${key})
      INSERT INTO error_reports (fingerprint, source, severity, company, user_label, device, version, screen, message, detail)
      VALUES (${key}, ${r.source}, ${r.severity}, ${r.company}, ${r.user}, ${r.device}, ${r.version}, ${r.screen}, ${r.message}, ${r.detail})
      ON CONFLICT (fingerprint) DO UPDATE SET
        count = error_reports.count + 1, last_seen = now(), user_label = excluded.user_label,
        device = excluded.device, version = excluded.version, detail = excluded.detail,
        status = CASE WHEN error_reports.status = 'fixed' THEN 'new' ELSE error_reports.status END
      RETURNING id, (SELECT status FROM old) AS previous`;
    const isNews = saved.previous === null || saved.previous === 'fixed';
    if (!isNews) return;
    // Oldest fixed reports go first
    await store.$executeRaw`DELETE FROM error_reports WHERE id IN (
      SELECT id FROM error_reports ORDER BY (status <> 'fixed') DESC, last_seen DESC OFFSET ${MAX_ROWS})`;
    if (r.severity === 'high') await email(saved.id, r);
  } catch (err) {
    logger.warn('report not saved', { message: (err as Error)?.message });
  }
}

let mail = { count: 0, resetAt: 0 };

async function email(id: number, r: NewReport): Promise<void> {
  const to = process.env.OWNER_EMAIL?.trim();
  const host = process.env.SMTP_HOST?.trim();
  if (!to || !host) return;
  if (Date.now() >= mail.resetAt) mail = { count: 0, resetAt: Date.now() + 60 * 60 * 1000 };
  if (++mail.count > MAX_EMAILS_PER_HOUR) return;
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = process.env.SMTP_USER?.trim();
  await nodemailer
    .createTransport({ host, port, secure: port === 465, auth: user ? { user, pass: process.env.SMTP_PASS } : undefined })
    .sendMail({
      from: process.env.SMTP_FROM || user || 'noreply@fams.local',
      to,
      subject: `FAMS HIGH, R-${id}: ${r.message.slice(0, 80)}`,
      text: `${r.message}\n\nWhere: ${r.screen}\nCompany: ${r.company ?? 'unknown'}\nDevice: ${r.device}\nVersion: ${r.version}\n\nOpen your dashboard at /owner for details.`,
    });
}

export type ReportRow = {
  id: number; source: string; severity: Severity; status: string; company: number | null;
  companyName: string | null; user: string; device: string; version: string; screen: string;
  message: string; detail: string; ownerNote: string; count: number; firstSeen: Date; lastSeen: Date;
};

export async function listReports(status?: string) {
  const store = await db();
  const where = status ? Prisma.sql`WHERE r.status = ${status}` : Prisma.empty;
  const names = isMultiCompany()
    ? Prisma.sql`c.name AS "companyName"`
    : Prisma.sql`NULL AS "companyName"`;
  const join = isMultiCompany() ? Prisma.sql`LEFT JOIN companies c ON c.id = r.company` : Prisma.empty;
  const reports = await store.$queryRaw<ReportRow[]>`
    SELECT r.id, r.source, r.severity, r.status, r.company, ${names}, r.user_label AS "user", r.device,
      r.version, r.screen, r.message, r.detail, r.owner_note AS "ownerNote", r.count,
      r.first_seen AS "firstSeen", r.last_seen AS "lastSeen"
    FROM error_reports r ${join} ${where} ORDER BY r.last_seen DESC LIMIT 200`;
  const [summary] = await store.$queryRaw<{ open: number; high: number; today: number }[]>`
    SELECT count(*) FILTER (WHERE status <> 'fixed')::int AS open,
      count(*) FILTER (WHERE status <> 'fixed' AND severity = 'high')::int AS high,
      count(*) FILTER (WHERE last_seen > now() - interval '24 hours')::int AS today
    FROM error_reports`;
  return { reports, summary };
}

export async function updateReport(id: number, status?: string, ownerNote?: string): Promise<boolean> {
  const store = await db();
  const changed = await store.$executeRaw`
    UPDATE error_reports SET status = COALESCE(${status ?? null}, status),
      owner_note = COALESCE(${ownerNote ?? null}, owner_note) WHERE id = ${id}`;
  return changed > 0;
}
