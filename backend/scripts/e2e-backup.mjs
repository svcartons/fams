/**
 * End to end: a company's backup holds that company only, and puts it back exactly.
 * Needs a throwaway Postgres, as test:security does. Run: cd backend && npm run test:backup
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const PORT = 3031;
const U = `http://127.0.0.1:${PORT}/api`;
const database = await throwawayDatabase('backup');
Object.assign(process.env, {
  DATABASE_URL: database.url, PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', BREVO_API_KEY: '', SMTP_HOST: '', MULTI_COMPANY: 'true',
  JWT_SECRET: 'backup-test-secret-backup-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'backup-test-key', OWNER_PASSWORD: 'owner-password-1',
});
const { encryptBiometric, decryptBiometric } = require('../dist/utils/biometricCrypto.js');
const { BACKUP_TABLES, LEFT_OUT, unlock, readLines } = require('../dist/modules/backup/rules.js');
const client = (url) => new PrismaClient({ datasources: { db: { url } } });
const one = client(asCompany(database.url, 1));
const all = client(database.superuserUrl);
let server;
async function start(env = process.env) {
  server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
}
const stop = () => new Promise((r) => { server.once('exit', r); server.kill('SIGTERM'); });
const call = async (method, url, token, body) => {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(U + url, {
    method, body: raw ? body : body && JSON.stringify(body),
    headers: { 'content-type': raw ? 'application/octet-stream' : 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
  });
  const bytes = Buffer.from(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(bytes); } catch { /* a file */ }
  return { status: r.status, bytes, body: json };
};
const login = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body.token;
const TABLES = [...BACKUP_TABLES, ...LEFT_OUT];
async function everything(company) {
  const out = {};
  for (const t of TABLES) out[t] = (await all.$queryRawUnsafe(`SELECT to_jsonb(t) AS r FROM "${t}" t WHERE company_id = ${company} ORDER BY id`)).map((x) => x.r);
  return out;
}

try {
  // A new table must be added to the backup, or left out on purpose
  const inDatabase = (await all.$queryRaw`SELECT DISTINCT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'company_id'`).map((r) => r.table_name);
  assert.deepEqual(inDatabase.filter((t) => t !== 'logins').sort(), [...TABLES].sort(), 'every company table is in the backup');

  for (const [name, user] of [['First Mills', 'boss'], ['Second Mills', 'rival']]) {
    if (user === 'boss') continue;
    execFileSync(process.execPath, ['dist/cli/company.js', 'add', name, user], { cwd: root, env: { ...process.env, COMPANY_PASSWORD: `${user}-password-1` } });
  }
  await start({ ...process.env, MULTI_COMPANY: '' });
  assert.equal((await call('POST', '/auth/setup', null, { username: 'boss', password: 'boss-password-1' })).status, 200);
  await stop();
  await start();
  let boss = await login('boss', 'boss-password-1');
  const rival = await login('rival', 'rival-password-1');
  assert.ok(boss && rival);
  assert.equal((await call('POST', '/auth/users', boss, { username: 'sup', password: 'super-password-1', name: 'Sup', role: 'supervisor' })).status, 201);
  let sup = await login('sup', 'super-password-1');

  // Rows in every table of company 1
  const { id: shiftId } = await one.shift.create({ data: { name: 'Day', startTime: '09:00', endTime: '17:00', capacity: 5 } });
  for (const n of [1, 2]) await one.worker.create({ data: { id: `w${n}`, employeeCode: `W${n}`, name: `मज़दूर "${n}" \\ O'Neil`, department: 'Packing', dailyWage: 512.35, shiftId, faceDescriptor: encryptBiometric('synthetic-test-template-' + n) } });
  await one.attendanceEvent.createMany({ data: Array.from({ length: 2345 }, (_, i) => ({ id: `e${i}`, workerId: 'w1', eventType: i % 2 ? 'checked-out' : 'checked-in', confidence: 91.25, timestamp: new Date(1766000000123 + i * 60000) })) });
  await one.punchSnapshot.create({ data: { id: 'p1', eventId: 'e1', workerId: 'w1', kind: 'punch', takenAt: new Date(), image: 'enc:v1:punchphoto' } });
  await one.dailyOverride.create({ data: { workerId: 'w1', date: '2026-12-01', hours: 7.5 } });
  await one.workerCheck.create({ data: { id: 'c1', workerId: 'w1', agreedOn: '2026-12-01', agreedBy: 'boss', agreedAt: new Date('2026-12-01T05:00:00Z'), adult: true, idType: 'voter' } });
  await one.leaveDay.create({ data: { workerId: 'w1', date: '2026-12-02', size: 1, paid: 0.5, note: 'बुखार' } });
  await one.manualCorrection.create({ data: { workerId: 'w1', requestedBy: 'boss', reason: 'forgot' } });
  await one.payrollExport.create({ data: { period: '2025-11', format: 'csv', workerCount: 2, finalizedAt: new Date(), status: 'finalized',
    reportSnapshot: '{"from":"2025-11-01","to":"2025-11-30","records":[]}', csvContent: 'synthetic payroll' } });
  await one.mobileTerminal.create({ data: { name: 'Gate', pairingCode: '123456' } });
  await one.payItem.create({ data: { id: 'i1', workerId: 'w1', month: '2026-12', kind: 'bonus', amount: 500, reason: 'Diwali' } });
  await one.advance.create({ data: { id: 'a1', workerId: 'w1', date: '2026-12-01', amount: 2000 } });
  await one.advanceRepayment.create({ data: { advanceId: 'a1', period: '2026-11', amount: 500 } });
  await one.advanceAgreement.create({ data: { id: 'g1', advanceId: 'a1', agreed: true, amount: 2000, takeFrom: 'salary', totalOwed: 2000, language: 'hi', liveCheck: true, image: 'enc:v1:advphoto' } });
  await one.festivalPlan.create({ data: { id: 'f1', name: 'Diwali', askFrom: '2026-11-01', closedFrom: '2026-11-08', closedTo: '2026-11-10', needed: 5 } });
  await one.festivalAnswer.create({ data: { planId: 'f1', workerId: 'w1', going: true } });

  // --- Who may take one ---
  assert.equal((await call('GET', '/backup')).status, 401);
  assert.equal((await call('GET', '/backup', sup)).status, 403, 'a supervisor may not');
  const kiosk = (await one.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } }))?.value;
  if (kiosk) assert.equal((await call('GET', '/backup', kiosk)).status, 403, 'the tablet may not');
  assert.deepEqual((({ on, lastSaved }) => ({ on, lastSaved }))((await call('GET', '/backup/status', boss)).body), { on: false, lastSaved: null });

  const taken = await call('GET', '/backup', boss);
  assert.equal(taken.status, 200, taken.bytes.toString().slice(0, 300));
  const file = taken.bytes;
  const before = await everything(1);
  const rivalBefore = await everything(2);
  for (const t of BACKUP_TABLES) assert.ok(before[t].length, `the test has rows in ${t}`);

  // --- What is in it ---
  let rows = 0;
  let text = '';
  for await (const line of readLines(unlock(file))) if (line.table) { rows += line.rows.length; text += JSON.stringify(line); for (const r of line.rows) assert.equal(r.company_id, 1, 'only this company'); }
  assert.equal(rows, BACKUP_TABLES.reduce((n, t) => n + before[t].length, 0));
  assert.ok(!text.includes('punchphoto') && !text.includes('advphoto'), 'no punch or advance photos');
  const rivalFile = (await call('GET', '/backup', rival)).bytes;
  for await (const line of readLines(unlock(rivalFile))) if (line.table) for (const r of line.rows) assert.equal(r.company_id, 2);

  // The hosted login can see past row security: the file must still hold one company
  await stop();
  await start({ ...process.env, MULTI_COMPANY: '', DATABASE_URL: database.superuserUrl });
  const hostedReply = await call('GET', '/backup', await login('boss', 'boss-password-1'));
  assert.equal(hostedReply.status, 200, hostedReply.bytes.toString().slice(0, 300));
  const hosted = hostedReply.bytes;
  let seen = 0;
  for await (const line of readLines(unlock(hosted))) if (line.table) for (const r of line.rows) { seen++; assert.equal(r.company_id, 1, 'only this company, even without row security'); }
  assert.ok(seen >= rows);
  const hostedOwner = (await call('POST', '/owner/login', null, { password: 'owner-password-1' })).body.token;
  assert.equal((await call('POST', '/owner/restore?company=1', hostedOwner, hosted)).status, 200);
  assert.deepEqual(await everything(2), rivalBefore, 'a restore there leaves the other company alone');
  await stop();
  await start();
  boss = await login('boss', 'boss-password-1');
  sup = await login('sup', 'super-password-1');

  // --- Saying it was saved ---
  assert.equal((await call('POST', '/backup/saved', boss)).body.on, true);
  assert.equal((await call('POST', '/backup/off', boss)).body.on, false);
  assert.equal((await call('POST', '/backup/saved', sup)).status, 403);

  // A failed enabled backup is visible and reported once, even across tabs.
  assert.equal((await call('POST', '/backup/failed', sup)).status, 403);
  await call('POST', '/backup/failed', boss);
  assert.equal((await one.auditLog.count({ where: { action: 'Backup Failed' } })), 0, 'disabled backups do not alert');
  assert.equal((await call('POST', '/backup/saved', boss)).body.on, true);
  const failures = await Promise.all(Array.from({ length: 5 }, () => call('POST', '/backup/failed', boss)));
  assert.ok(failures.every((r) => r.status === 200 && r.body.lastFailed), 'a failed save is shown');
  assert.equal((await one.auditLog.count({ where: { action: 'Backup Failed' } })), 1, 'retries make one alert');
  assert.ok((await call('GET', '/backup/status', boss)).body.lastFailed);
  assert.equal((await call('GET', '/backup/status', rival)).body.lastFailed, null, 'other companies cannot see the alert');
  assert.equal((await call('POST', '/backup/saved', boss)).body.lastFailed, null, 'a successful save clears the alert');
  assert.ok((await call('POST', '/backup/failed', boss)).body.lastFailed, 'a later failed save alerts again');
  for (let i = 0; i < 8; i++) {
    assert.equal((await call('POST', '/backup/saved', boss)).body.lastFailed, null, 'rapid save clears the failure');
    assert.ok((await call('POST', '/backup/failed', boss)).body.lastFailed, 'rapid failure stays after its save');
  }
  assert.equal((await one.auditLog.count({ where: { action: 'Backup Failed' } })), 10);

  // --- Damage, then the restore ---
  await one.worker.update({ where: { id: 'w2' }, data: { name: 'Wrong', dailyWage: 1 } });
  await one.attendanceEvent.deleteMany({ where: { id: { startsWith: 'e2' } } });
  await one.advance.delete({ where: { id: 'a1' } });
  await one.worker.create({ data: { id: 'w3', employeeCode: 'W3', name: 'Added later', department: 'x' } });
  await one.systemSetting.deleteMany();

  assert.equal((await call('POST', '/owner/restore', boss, file)).status, 401, 'a company admin may not restore');
  const owner = (await call('POST', '/owner/login', null, { password: 'owner-password-1' })).body.token;
  const damaged = await everything(1);
  const check = await call('POST', '/owner/restore', owner, file);
  assert.equal(check.status, 200);
  assert.equal(check.body.company, 1);
  assert.equal(check.body.counts.Worker, 2);
  const broken = Buffer.from(file);
  broken[500] ^= 1;
  assert.equal((await call('POST', '/owner/restore?company=1', owner, broken)).status, 400);
  assert.equal((await call('POST', '/owner/restore?company=2', owner, file)).status, 400, 'not into another company');
  assert.deepEqual(await everything(1), damaged, 'checking and refused files change nothing');

  // A username another company took meanwhile stops it, and nothing changes
  await all.$executeRaw`UPDATE logins SET company_id = 2 WHERE username = 'sup'`;
  assert.equal((await call('POST', '/owner/restore?company=1', owner, file)).status, 500);
  assert.deepEqual(await everything(1), damaged, 'a failed restore changes nothing');
  await all.$executeRaw`UPDATE logins SET company_id = 1 WHERE username = 'sup'`;

  const done = await call('POST', '/owner/restore?company=1', owner, file);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const after = await everything(1);
  assert.equal(decryptBiometric((await one.worker.findUniqueOrThrow({ where: { id: 'w1' } })).faceDescriptor), 'synthetic-test-template-1');
  for (const t of TABLES) {
    if (t === 'AuditLog') {
      const ids = new Set(after[t].map((r) => r.id));
      assert.ok(before[t].every((r) => ids.has(r.id)) && after[t].length > before[t].length, 'the audit log keeps both');
    } else if (t === 'PunchHistory') {
      const ids = new Set(after[t].map(r => r.id));
      assert.ok([...before[t], ...damaged[t]].every(r => ids.has(r.id)), 'restore retains both histories');
    } else if (t === 'User') {
      const plain = (list) => list.map(({ sessionVersion, ...r }) => r);
      assert.deepEqual(plain(after[t]), plain(before[t]));
    } else if (t === 'PunchSnapshot') {
      assert.deepEqual(after[t], before[t], 'punch photos are still joined to their punches');
    } else if (t === 'AdvanceAgreement') {
      assert.deepEqual(after[t], before[t].map((r) => ({ ...r, image: null })), 'the deleted photo is gone for good');
    } else assert.deepEqual(after[t], before[t], t);
  }
  assert.deepEqual(await everything(2), rivalBefore, 'the other company is untouched');
  assert.equal((await call('GET', '/workers', rival)).status, 200);
  await new Promise((r) => setTimeout(r, 31_000)); // session numbers are remembered for 30 seconds
  assert.equal((await call('GET', '/workers', boss)).status, 401, 'old sessions have ended');
  const again = await login('boss', 'boss-password-1');
  assert.equal((await call('GET', '/workers', again)).body.length, 2);
  console.log(`backup end to end: ok (${rows} rows, ${file.length} bytes)`);
} finally {
  server?.kill('SIGKILL');
  await one.$disconnect();
  await all.$disconnect();
  await database.drop();
}
