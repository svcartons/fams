/** Makes a company's backup file, and puts one back. */
import { Prisma } from '@prisma/client';
import { Readable, type Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { createGzip } from 'zlib';
import prisma, { companyId, ownerDatabase, setCompany } from '../../db';
import { companyById, normaliseUsername } from '../../core/registry';
import { runAsCompany } from '../../core/tenant';
import { sendWebhookNotification } from '../../utils/notifications';
import { clearSettingsCache } from '../../utils/settingsCache';
import { writeAuditLog } from '../../utils/audit';
import { forgetPlan } from '../festival';
import { BACKUP_TABLES, BadBackup, FAILED, inspect, isLate, LATE, LATE_AFTER_DAYS, lock, readLines, SAVED, TURNED_OFF, unlock } from './rules';

const ROWS_AT_ONCE = 1000;
const LONGEST = 110_000; // the website gives up on a request after two minutes
const table = (name: string) => Prisma.raw(`"${name}"`);

/** Streams the current company's rows, all as they were at one moment. */
export async function writeBackup(out: Writable): Promise<void> {
  const id = companyId();
  const company = await companyById(id);
  await prisma.$transaction(async (tx) => {
    async function* lines() {
      yield `${JSON.stringify({ version: 1, company: id, name: company?.name ?? '', createdAt: new Date().toISOString() })}\n`;
      const done: Record<string, number> = {};
      for (const name of BACKUP_TABLES) {
        done[name] = 0;
        let after = '';
        for (;;) {
          // The company is named here too: the hosted database user can see past row security
          const found = await tx.$queryRaw<{ id: string; row: Record<string, unknown> }[]>`
            SELECT t.id, to_jsonb(t) AS row FROM ${table(name)} t
            WHERE t.company_id = ${id} AND t.id > ${after} ORDER BY t.id LIMIT ${ROWS_AT_ONCE}`;
          if (!found.length) break;
          after = found[found.length - 1].id;
          done[name] += found.length;
          const rows = found.map((f) => (name === 'AdvanceAgreement' ? { ...f.row, image: null } : f.row));
          yield `${JSON.stringify({ table: name, rows })}\n`;
          if (found.length < ROWS_AT_ONCE) break;
        }
      }
      yield `${JSON.stringify({ done })}\n`;
    }
    await pipeline(Readable.from(lines(), { objectMode: false }), createGzip(), lock(), out);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: LONGEST, maxWait: 10_000 });
}

/** How backups stand, from the newest backup entry in the audit log. */
export const lastBackupEntry = () => prisma.auditLog.findFirst({
  where: { action: { in: [SAVED, TURNED_OFF, LATE] } },
  orderBy: { createdAt: 'desc' },
  select: { action: true, createdAt: true },
});

export async function backupStatus() {
  const [entry, saved, failed] = await Promise.all([
    lastBackupEntry(),
    prisma.auditLog.findFirst({ where: { action: SAVED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true, actor: true } }),
    prisma.auditLog.findFirst({ where: { action: FAILED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  return { company: companyId(), on: !!entry && entry.action !== TURNED_OFF, turnedOff: entry?.action === TURNED_OFF,
    lastSaved: saved?.createdAt ?? null, lastFailed: failed && (!saved || failed.createdAt > saved.createdAt) ? failed.createdAt : null,
    by: saved?.actor ?? null };
}

/** Serialize backup events and keep their timestamps ordered, even across clock skew. */
async function backupEventTime(tx: Prisma.TransactionClient): Promise<Date> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(71862, ${companyId()}::int)`;
  const [{ now }] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  const latest = await tx.auditLog.findFirst({
    where: { action: { in: [SAVED, TURNED_OFF, LATE, FAILED] } },
    orderBy: { createdAt: 'desc' }, select: { createdAt: true },
  });
  return new Date(Math.max(now.getTime(), (latest?.createdAt.getTime() ?? 0) + 1));
}

export async function recordBackupAction(action: typeof SAVED | typeof TURNED_OFF, actor: string, details: string, ipAddress: string): Promise<void> {
  await prisma.$transaction(async tx => {
    const createdAt = await backupEventTime(tx);
    await writeAuditLog({ actor, action, target: 'Backup', details, ipAddress, createdAt }, tx);
  });
}

/** Report a failed enabled backup once per 24 hours, even when several tabs fail together. */
export async function reportBackupFailure(): Promise<void> {
  const recorded = await prisma.$transaction(async tx => {
    const now = await backupEventTime(tx);
    const entry = await tx.auditLog.findFirst({ where: { action: { in: [SAVED, TURNED_OFF, LATE] } }, orderBy: { createdAt: 'desc' }, select: { action: true } });
    if (!entry || entry.action === TURNED_OFF) return false;
    const latest = await tx.auditLog.findFirst({ where: { action: FAILED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    const saved = await tx.auditLog.findFirst({ where: { action: SAVED }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    if (latest && latest.createdAt.getTime() > now.getTime() - 86_400_000 && (!saved || latest.createdAt > saved.createdAt)) return false;
    await writeAuditLog({ actor: 'System', action: FAILED, target: 'Backup', details: 'Daily backup did not finish on the company computer', createdAt: now }, tx);
    return true;
  });
  if (recorded) await sendWebhookNotification('notif_backup_late', '💾 **Daily backup failed**\nOpen Settings → Backup on the company computer and save a copy now.');
}

/** Tells the company once when its computer has stopped saving backups. */
export async function checkLateBackup(now: Date = new Date()): Promise<void> {
  if (!isLate(await lastBackupEntry(), now)) return;
  await writeAuditLog({ actor: 'System', action: LATE, target: 'Backup', details: `No backup saved for ${LATE_AFTER_DAYS} days` });
  await sendWebhookNotification(
    'notif_backup_late',
    `💾 **No Backup for ${LATE_AFTER_DAYS} Days**\nOpen FAMS as an admin, in Chrome or Edge, on the computer that keeps your backups.`,
  );
}

export async function readBackup(file: Buffer) {
  const zipped = unlock(file);
  return { zipped, summary: await inspect(zipped) };
}

/**
 * Puts a company back as it was in the file: all of it or nothing. Rows added since are lost, except the
 * audit log, which keeps both. Punch photos still in the database stay. Everyone has to sign in again.
 */
export async function restoreBackup(zipped: Buffer, target: number): Promise<void> {
  const company = await companyById(target);
  if (!company) throw new BadBackup('That company does not exist here.');
  await ownerDatabase.$transaction(async (tx) => {
    await setCompany(tx, target);
    // Only this restore transaction may replace closed rows. Preserve the append-only journal.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(71861, ${target}::int)`;
    await tx.$executeRaw`SELECT set_config('app.restoring_company', ${String(target)}, true)`;
    const photos = await tx.$queryRaw<{ id: string; eventId: string }[]>`
      SELECT id, "eventId" FROM "PunchSnapshot" WHERE company_id = ${target} AND "eventId" IS NOT NULL`;
    const answers = await tx.$queryRaw<{ id: string; image: string }[]>`
      SELECT id, image FROM "AdvanceAgreement" WHERE company_id = ${target} AND image IS NOT NULL`;

    for (const name of [...BACKUP_TABLES].reverse()) {
      if (name !== 'AuditLog' && name !== 'PunchHistory') await tx.$executeRaw`DELETE FROM ${table(name)} WHERE company_id = ${target}`;
    }
    const columns = new Map<string, Set<string>>();
    for (const c of await tx.$queryRaw<{ table_name: string; column_name: string }[]>`
      SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema()`) {
      columns.set(c.table_name, (columns.get(c.table_name) ?? new Set()).add(c.column_name));
    }
    for await (const line of readLines(zipped)) {
      if (!('table' in line)) continue;
      if (!(BACKUP_TABLES as readonly string[]).includes(line.table)) throw new BadBackup(`This backup has data this version does not know: ${line.table}`);
      const known = columns.get(line.table)!;
      // An older file lacks newer columns: they are left out, so they take their default
      const names = Object.keys(line.rows[0]).filter((c) => known.has(c));
      const list = Prisma.raw(names.map((c) => `"${c.replace(/"/g, '""')}"`).join(', '));
      const rows = JSON.stringify(line.rows.map((r) => ({ ...r, company_id: target })));
      await tx.$executeRaw`
        INSERT INTO ${table(line.table)} (${list})
        SELECT ${list} FROM jsonb_populate_recordset(NULL::${table(line.table)}, ${rows}::jsonb)
        ${line.table === 'AuditLog' || line.table === 'PunchHistory' ? Prisma.sql`ON CONFLICT DO NOTHING` : Prisma.empty}`;
    }

    // Older archives predate PunchHistory. Seed the original state once for these events.
    await tx.$executeRaw`
      INSERT INTO "PunchHistory" (company_id, "eventId", "clientEventId", operation, data)
      SELECT e.company_id, e.id, e."clientEventId", 'BASELINE', to_jsonb(e)
      FROM "AttendanceEvent" e WHERE e.company_id = ${target}
        AND NOT EXISTS (SELECT 1 FROM "PunchHistory" h WHERE h.company_id = e.company_id AND h."eventId" = e.id)`;

    await tx.$executeRaw`
      UPDATE "PunchSnapshot" p SET "eventId" = o."eventId" FROM jsonb_to_recordset(${JSON.stringify(photos)}::jsonb) AS o(id text, "eventId" text)
      WHERE p.id = o.id AND p.company_id = ${target} AND EXISTS (SELECT 1 FROM "AttendanceEvent" e WHERE e.id = o."eventId")`;
    await tx.$executeRaw`
      UPDATE "AdvanceAgreement" a SET image = o.image FROM jsonb_to_recordset(${JSON.stringify(answers)}::jsonb) AS o(id text, image text)
      WHERE a.id = o.id AND a.company_id = ${target}`;
    // A number no old session can hold: a sign-in ended since the backup must not come back to life
    await tx.$executeRaw`UPDATE "User" SET "sessionVersion" = extract(epoch FROM now())::int WHERE company_id = ${target}`;

    const users = await tx.$queryRaw<{ username: string }[]>`SELECT username FROM "User" WHERE company_id = ${target}`;
    await tx.$executeRaw`DELETE FROM logins WHERE company_id = ${target}`;
    // A name another company has taken since stops the restore here, and nothing changes
    for (const u of users) await tx.$executeRaw`INSERT INTO logins (username, company_id) VALUES (${normaliseUsername(u.username)}, ${target})`;
  }, { timeout: LONGEST, maxWait: 10_000 });

  await runAsCompany(company, async () => {
    clearSettingsCache();
    forgetPlan();
    await writeAuditLog({ actor: 'FAMS owner', action: 'Backup Restored', target: 'Backup', details: 'The company was put back from a backup file' });
  });
}
