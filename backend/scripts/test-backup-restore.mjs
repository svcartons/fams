// Exercise a custom-format PostgreSQL archive using synthetic data in two new databases.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, readdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const dir = mkdtempSync(join(tmpdir(), 'fams-restore-'));
const payroll = join(dir, 'exports');
mkdirSync(payroll);
writeFileSync(join(payroll, 'example.csv.snapshot.json'), '{"total":125}');
writeFileSync(join(payroll, 'example.csv'), 'pay\n125\n');
const clients = [];
function client(url) {
  const db = new PrismaClient({ datasources: { db: { url } } });
  clients.push(db);
  return db;
}
function pg(command, url, args, extraEnv = {}) {
  const u = new URL(url);
  execFileSync(command, args, { env: { ...process.env, BACKUPS_DIR: dir, PAYROLL_DIR: payroll, BACKUP_ONCE: '1', BACKUP_CURRENT_DATABASE_ONLY: '1', BACKUP_START_DELAY_SEC: '0', PGHOST: u.hostname, PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1), ...extraEnv } });
}
let source, target;
try {
  source = await throwawayDatabase('backup_source');
  target = await throwawayDatabase('backup_restore');
  const db = client(asCompany(source.url));
  const worker = await db.worker.create({ data: { employeeCode: 'TEST', name: 'Restore test', department: 'Test' } });
  await db.attendanceEvent.create({ data: { workerId: worker.id, eventType: 'checked-in', clientEventId: 'restore-test' } });
  await db.payrollExport.create({ data: { period: '2026-01', status: 'finalized', finalizedAt: new Date(), workerCount: 1, format: 'CSV' } });
  const read = db => Promise.all([db.worker.findMany(), db.attendanceEvent.findMany(), db.payrollExport.findMany()]);
  const expected = await read(db);
  // Only list the synthetic source database, even on a shared development server.
  pg('sh', source.superuserUrl, ['../backup/backup.sh']);
  const failedDir = join(dir, 'failed-cycle');
  mkdirSync(failedDir);
  assert.throws(() => pg('sh', source.superuserUrl, ['../backup/backup.sh'], {
    BACKUPS_DIR: failedDir, PGDATABASE: 'missing_backup_database',
  }));
  assert.equal(readdirSync(failedDir).some(name => name.startsWith('payroll_')), false);
  const files = readdirSync(dir);
  const file = join(dir, files.find(name => /^fams_\d+_\d+\.dump$/.test(name)));
  const archive = join(dir, files.find(name => name.endsWith('.tar.gz')));
  const encrypted = join(dir, 'encrypted');
  const decrypted = join(dir, 'decrypted');
  const keyFile = join(dir, 'copy-key');
  writeFileSync(keyFile, randomBytes(48), { mode: 0o600 });
  execFileSync(process.execPath, ['../backup/secure-copy.mjs', 'encrypt', dir, encrypted, keyFile]);
  execFileSync(process.execPath, ['../backup/secure-copy.mjs', 'decrypt', encrypted, decrypted, keyFile]);
  assert.deepEqual(readFileSync(join(decrypted, file.split('/').at(-1))), readFileSync(file));
  assert.deepEqual(readFileSync(join(decrypted, archive.split('/').at(-1))), readFileSync(archive));
  assert.notDeepEqual(readFileSync(join(encrypted, archive.split('/').at(-1) + '.enc')).subarray(0, 16), readFileSync(archive).subarray(0, 16));
  const wrongKey = join(dir, 'wrong-key');
  writeFileSync(wrongKey, randomBytes(48), { mode: 0o600 });
  assert.throws(() => execFileSync(process.execPath, ['../backup/secure-copy.mjs', 'decrypt', encrypted, join(dir, 'wrong-restore'), wrongKey], { stdio: 'pipe' }));
  const damaged = join(dir, 'damaged');
  mkdirSync(damaged);
  const encryptedDumpName = file.split('/').at(-1) + '.enc';
  const damagedBytes = readFileSync(join(encrypted, encryptedDumpName));
  damagedBytes[damagedBytes.length - 1] ^= 1;
  writeFileSync(join(damaged, encryptedDumpName), damagedBytes);
  assert.throws(() => execFileSync(process.execPath, ['../backup/secure-copy.mjs', 'decrypt', damaged, join(dir, 'damaged-restore'), keyFile], { stdio: 'pipe' }));
  const restored = join(dir, 'restored');
  mkdirSync(restored);
  execFileSync('tar', ['-xzf', join(decrypted, archive.split('/').at(-1)), '-C', restored]);
  for (const name of readdirSync(payroll)) {
    assert.deepEqual(readFileSync(join(restored, name)), readFileSync(join(payroll, name)));
  }
  pg('pg_restore', target.superuserUrl, ['--exit-on-error', '--single-transaction', '--clean', '--if-exists',
    '-d', new URL(target.superuserUrl).pathname.slice(1), join(decrypted, file.split('/').at(-1))]);
  assert.deepEqual(await read(client(asCompany(target.url))), expected);
  assert.equal(await client(target.url).worker.count(), 0, 'unscoped reads must remain isolated after restore');
  console.log('Backup restore passed for worker, punch, finalized export metadata and company isolation');
} finally {
  await Promise.all(clients.map(db => db.$disconnect()));
  await Promise.all([source?.drop(), target?.drop()]);
  rmSync(dir, { recursive: true, force: true });
}
