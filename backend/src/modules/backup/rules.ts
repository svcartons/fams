/** The backup file: what is in it, and how it is locked. No database access. */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync, type DecipherGCM } from 'crypto';
import { createInterface } from 'readline';
import { Readable, Transform } from 'stream';
import { createGunzip } from 'zlib';

/**
 * Every company table, parents before children, so a restore can insert in this order.
 * Punch photos stay out: they are large and are deleted after 60 days anyway. Payslip links stay out
 * too: they stop after 14 days, and a restore should not bring one back.
 */
export const BACKUP_TABLES = [
  'Shift', 'Worker', 'User', 'MobileTerminal', 'AttendanceEvent', 'DailyOverride', 'LeaveDay', 'WorkerCheck', 'ManualCorrection',
  'AuditLog', 'SystemSetting', 'PayrollExport', 'PayItem', 'Advance', 'AdvanceRepayment', 'AdvanceAgreement',
  'FestivalPlan', 'FestivalAnswer', 'PunchHistory',
] as const;
export const LEFT_OUT = ['PunchSnapshot', 'PayslipLink'];

/** File: START, 12-byte IV, locked data, 16-byte tag, END. The app checks START and END before saving. */
export const START = Buffer.from('FAMSBAK1');
export const END = Buffer.from('FAMSEND1');
const IV = 12;
const TAG = 16;

export type Heading = { version: 1; company: number; name: string; createdAt: string };
export type Line = Heading | { table: string; rows: Record<string, unknown>[] } | { done: Record<string, number> };

export class BadBackup extends Error {}

/** Its own key, made from the biometric key, so the file is useless to anyone who copies the computer. */
function key(): Buffer {
  const secret = process.env.BIOMETRIC_ENCRYPTION_KEY?.trim();
  if (!secret) throw new Error('BIOMETRIC_ENCRYPTION_KEY must be set');
  return scryptSync(secret, 'fams-backup', 32);
}

export function lock(): Transform {
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  let started = false;
  return new Transform({
    transform(chunk, _encoding, done) {
      if (!started) this.push(Buffer.concat([START, iv]));
      started = true;
      done(null, cipher.update(chunk));
    },
    flush(done) {
      this.push(cipher.final());
      this.push(Buffer.concat([cipher.getAuthTag(), END]));
      done();
    },
  });
}

/** Refuses a file that is cut short, changed, or locked with another server's key, before any of it is used. */
export function unlock(file: Buffer): Buffer {
  const smallest = START.length + IV + TAG + END.length;
  if (file.length < smallest || !file.subarray(0, START.length).equals(START)) throw new BadBackup('This is not a FAMS backup file.');
  if (!file.subarray(-END.length).equals(END)) throw new BadBackup('This backup file is not complete.');
  const data = file.subarray(START.length + IV, -(TAG + END.length));
  const decipher = createDecipheriv('aes-256-gcm', key(), file.subarray(START.length, START.length + IV)) as DecipherGCM;
  decipher.setAuthTag(file.subarray(-(TAG + END.length), -END.length));
  try {
    return Buffer.concat([decipher.update(data), decipher.final()]);
  } catch {
    throw new BadBackup('This file was changed, or it was made by a server with a different face data key.');
  }
}

/** The lines of an unlocked backup, one at a time, so a large one is never all in memory as objects. */
export async function* readLines(zipped: Buffer): AsyncGenerator<Line> {
  const input = Readable.from([zipped]).pipe(createGunzip());
  for await (const line of createInterface({ input, crlfDelay: Infinity })) if (line) yield JSON.parse(line) as Line;
}

/** What a backup holds, without touching the database. */
export async function inspect(zipped: Buffer): Promise<Heading & { counts: Record<string, number> }> {
  let heading: Heading | null = null;
  let done: Record<string, number> | null = null;
  const counts: Record<string, number> = {};
  for await (const line of readLines(zipped)) {
    if ('version' in line) heading = line;
    else if ('done' in line) done = line.done;
    else counts[line.table] = (counts[line.table] ?? 0) + line.rows.length;
  }
  if (!heading || heading.version !== 1 || !done) throw new BadBackup('This backup file is not complete.');
  for (const [table, n] of Object.entries(done)) if ((counts[table] ?? 0) !== n) throw new BadBackup('This backup file is not complete.');
  return { ...heading, counts: done };
}

export const LATE_AFTER_DAYS = 3;

/** Whether nobody has saved a backup for too long. Only for a company that has switched backups on. */
export const isLate = (last: { action: string; createdAt: Date } | null, now: Date): boolean =>
  last?.action === SAVED && now.getTime() - last.createdAt.getTime() > LATE_AFTER_DAYS * 86_400_000;

/** Audit log actions. The newest one says how backups stand, so nothing else has to be stored. */
export const SAVED = 'Backup Saved';
export const TURNED_OFF = 'Backup Turned Off';
export const LATE = 'Backup Late';
export const FAILED = 'Backup Failed';
