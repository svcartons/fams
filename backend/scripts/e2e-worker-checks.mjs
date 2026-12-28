/**
 * End to end: no face is saved without consent and 18 or older, with two companies on one server.
 * Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:checks
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const PORT = 3027;
const U = `http://127.0.0.1:${PORT}/api`;
const database = await throwawayDatabase('checks');
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error',
  JWT_SECRET: 'checks-test-secret-checks-test-secret-checks', BIOMETRIC_ENCRYPTION_KEY: 'checks-test-key',
});
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');
const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}` });
  const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } });
  for (const code of ['W1', 'W2']) await db.worker.create({ data: { employeeCode: code, name: `${code} of ${n}`, department: 'Packing' } });
  return { db };
};
const one = await make(1);
const two = await make(2);
const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 330 * 60000 + 86_400_000).toISOString().slice(0, 10);

const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  const call = async (method, url, token, body) => {
    const r = await fetch(U + url, { method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const signIn = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body.token;
  const boss = await signIn('boss1', 'boss-password-1');
  const other = await signIn('boss2', 'boss-password-2');
  await one.db.user.create({ data: { username: 'sup1', name: 'Supervisor', role: 'supervisor', passwordHash: await require('bcryptjs').hash('sup-password-123', 4) } });
  await ownerDatabase.login.create({ data: { username: 'sup1', companyId: (await one.db.user.findFirst({ where: { username: 'sup1' } })).companyId } });
  const sup = await signIn('sup1', 'sup-password-123');
  const descriptor = Array(128).fill(0.1);
  const scan = (token, code = 'W1') => call('PATCH', `/workers/${code}/face`, token, { faceDescriptor: descriptor });
  const check = (token, body, code = 'W1') => call('PUT', `/workers/${code}/check`, token, body);
  const listed = async (token, code = 'W1') => (await call('GET', '/workers', token)).body.find((w) => w.employeeCode === code);
  const face = async (code = 'W1') => (await one.db.worker.findFirst({ where: { employeeCode: code } })).faceDescriptor;

  // --- Nothing recorded: no face, by any route ---
  assert.deepEqual([(await scan(boss)).status, (await scan(boss)).body.code], [409, 'CONSENT_NEEDED']);
  assert.equal((await call('POST', '/workers', boss, { employeeCode: 'W9', name: 'New', department: 'X', faceDescriptor: descriptor })).status, 409, 'not while adding a worker either');
  assert.equal(await one.db.worker.count({ where: { employeeCode: 'W9' } }), 0);

  // --- An ID check or an age alone is not consent ---
  assert.equal((await check(boss, { adult: true, idType: 'voter', idMatches: true, idNumber: 'ABC1234567' })).status, 200);
  assert.equal((await scan(boss)).status, 409);
  assert.equal(await face(), null);
  assert.equal((await check(boss, { agreedOn: tomorrow, adult: true })).status, 400);

  // --- Consent opens the scan, and keeps the ID check ---
  const saved = await check(boss, { agreedOn: today, adult: true });
  assert.equal(saved.status, 200);
  assert.deepEqual([saved.body.agreedOn, saved.body.agreedBy, saved.body.adult, saved.body.idType, saved.body.idCheckedBy], [today, 'boss1', true, 'voter', 'boss1']);
  assert.equal((await scan(boss)).status, 200);
  assert.ok(await face());
  const shown = await listed(boss);
  assert.deepEqual([shown.hasFace, shown.check.agreedOn], [true, today]);
  assert.deepEqual([(await listed(boss, 'W2')).hasFace, (await listed(boss, 'W2')).check], [false, null]);

  // --- No ID number anywhere, and a line in the audit log each time ---
  const rows = JSON.stringify([await one.db.workerCheck.findMany(), await one.db.auditLog.findMany()]);
  assert.ok(!rows.includes('ABC1234567'));
  assert.equal(await one.db.auditLog.count({ where: { action: 'Worker Checks Recorded' } }), 2);

  // --- Who may record it ---
  assert.equal((await check(null, { agreedOn: today, adult: true })).status, 401);
  assert.equal((await check(sup, { agreedOn: today, adult: true }, 'W2')).status, 403, 'supervisor, not allowed in Settings');
  assert.equal((await call('PUT', '/settings', boss, { perm_supervisor_enroll_workers: 'true' })).status, 200);
  assert.equal((await scan(sup, 'W2')).status, 409, 'allowed to enrol, but still needs consent');
  assert.equal((await check(sup, { agreedOn: today, adult: true }, 'W2')).status, 200);
  assert.equal((await scan(sup, 'W2')).status, 200);
  const kiosk = (await one.db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } })).value;
  assert.ok((await check(kiosk, { agreedOn: today, adult: true })).status >= 401, 'the gate tablet cannot');

  // --- Another company: its own W1 has nothing recorded, and cannot see ours ---
  assert.equal((await listed(other)).check, null);
  assert.equal((await scan(other)).status, 409);
  assert.equal(await two.db.workerCheck.count(), 0);

  // --- Two saves at once leave one record ---
  await Promise.all([1, 2, 3].map(() => check(other, { agreedOn: today, adult: true })));
  assert.equal(await two.db.workerCheck.count(), 1);

  // --- A worker taken off the list keeps the record, loses the face, and gets no new one ---
  assert.equal((await call('DELETE', '/workers/W1', boss)).status, 200);
  assert.equal(await face(), null);
  assert.equal(await one.db.workerCheck.count({ where: { worker: { employeeCode: 'W1' } } }), 1);
  assert.equal((await check(boss, { agreedOn: today, adult: true })).status, 404);

  // --- The database itself refuses consent without 18 or older ---
  const w = await two.db.worker.findFirst({ where: { employeeCode: 'W2' } });
  await assert.rejects(two.db.workerCheck.create({ data: { id: 'x', workerId: w.id, agreedOn: today } }));
  console.log('worker checks end to end: ok');
} finally {
  server.kill();
  await Promise.all([one.db.$disconnect(), two.db.$disconnect(), ownerDatabase.$disconnect()]);
}
