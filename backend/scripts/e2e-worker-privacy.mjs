/**
 * End to end: who may see workers, wages and face data, and that the supervisor settings are for staff only.
 * Needs a throwaway Postgres, as test:security does. Run: cd backend && npm run test:privacy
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
const PORT = 3042;
const U = `http://127.0.0.1:${PORT}/api`;
const database = await throwawayDatabase('privacy');
Object.assign(process.env, {
  DATABASE_URL: database.url, PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error', BREVO_API_KEY: '', SMTP_HOST: '',
  JWT_SECRET: 'privacy-test-secret-privacy-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'privacy-test-key',
});
for (const key of ['MULTI_COMPANY', 'ORIGIN_SECRET', 'TRUST_PROXY']) delete process.env[key];
const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, 1) } } });
const server = spawn(process.execPath, ['dist/index.js'], { cwd: root, env: process.env, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  const call = async (method, url, token, body) => {
    const r = await fetch(U + url, { method, body: body && JSON.stringify(body), headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) } });
    const text = await r.text();
    return { status: r.status, text, body: JSON.parse(text) };
  };
  const login = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body.token;
  assert.equal((await call('POST', '/auth/setup', null, { username: 'boss', password: 'admin-password-1' })).status, 200);
  const boss = await login('boss', 'admin-password-1');
  const people = {};
  for (const role of ['supervisor', 'hr', 'viewer']) {
    assert.equal((await call('POST', '/auth/users', boss, { username: role, password: 'their-password-1', name: role, role })).status, 201);
    people[role] = await login(role, 'their-password-1');
  }
  const { supervisor, hr, viewer } = people;
  const set = async (values) => assert.equal((await call('PUT', '/settings', boss, values)).status, 200);
  const worker = await db.worker.create({ data: { employeeCode: 'W1', name: 'Ravi', department: 'Packing', dailyWage: 777, overtimeRate: 88, faceDescriptor: 'FACE-DATA' } });
  await db.workerCheck.create({ data: { id: 'c', workerId: worker.id, agreedOn: '2026-12-01', adult: true } });
  const reads = ['/workers', '/workers/W1', '/workers/W1/summary'];
  const PAY = /"(dailyWage|overtimeRate|monthlySalary)"/;

  // --- The face data never leaves through an ordinary answer, whoever asks ---
  await set({ perm_supervisor_salary_view: 'true', perm_supervisor_worker_view: 'true', perm_supervisor_enroll_workers: 'true', perm_supervisor_correction_approve: 'true' });
  for (const who of [boss, supervisor, hr]) for (const url of reads) {
    const r = await call('GET', url, who);
    assert.equal(r.status, 200, url);
    assert.ok(!/FACE-DATA|"faceDescriptor"/.test(r.text), `${url} sends face data`);
    assert.match(r.text, PAY, `${url} keeps pay for someone who may see it`);
  }
  const seen = (await call('GET', '/workers', boss)).body[0];
  assert.deepEqual([seen.hasFace, seen.check.adult, seen.dailyWage, seen.id], [true, true, 777, worker.id]);

  // --- Salaries hidden: no wage or salary anywhere a supervisor reads or changes a worker ---
  await set({ perm_supervisor_salary_view: 'false' });
  for (const who of [supervisor, hr]) for (const url of reads) {
    const r = await call('GET', url, who);
    assert.equal(r.status, 200, url);
    assert.ok(!PAY.test(r.text), `${url} sends pay`);
  }
  assert.equal((await call('GET', '/workers', boss)).body[0].dailyWage, 777, 'the admin still sees it');
  const changed = await call('PUT', '/workers/W1', supervisor, { name: 'Ravi K' });
  assert.equal(changed.status, 200);
  assert.ok(!PAY.test(changed.text) && !/FACE-DATA/.test(changed.text), 'the answer to a change');
  assert.equal((await db.worker.findUnique({ where: { id: worker.id } })).dailyWage, 777, 'the wage is untouched');
  const added = await call('POST', '/workers', supervisor, { employeeCode: 'W2', name: 'Meena', department: 'Packing' });
  assert.equal(added.status, 201);
  assert.ok(!PAY.test(added.text));

  // --- Corrections carry the worker's name, not the whole record ---
  const ask = (closing) => call('POST', '/corrections', supervisor, { employeeCode: 'W1', eventType: 'checked-in', reason: 'Forgot', correctedTime: closing });
  const one = await ask('2026-12-07T09:00');
  const two = await ask('2026-12-08T09:00');
  const approved = await call('PATCH', `/corrections/${one.body.id}/approve`, supervisor, {});
  const rejected = await call('PATCH', `/corrections/${two.body.id}/reject`, supervisor, {});
  assert.deepEqual([one.status, approved.status, rejected.status], [201, 200, 200]);
  for (const r of [one, approved, rejected]) {
    assert.ok(!PAY.test(r.text) && !/faceDescriptor|avatarPhoto/.test(r.text), 'a correction sends the whole worker');
    assert.equal(r.body.worker.name, 'Ravi K');
  }

  // --- The worker list switched off: every way to read a worker is closed ---
  await set({ perm_supervisor_worker_view: 'false' });
  for (const url of reads) {
    assert.equal((await call('GET', url, supervisor)).status, 403, url);
    assert.equal((await call('GET', url, boss)).status, 200, url);
  }

  // --- The settings are for supervisors and HR. Any other kind of account gets none of it ---
  await set({ perm_supervisor_worker_view: 'true', perm_supervisor_salary_view: 'true', perm_supervisor_worker_delete: 'true', perm_supervisor_export_payroll: 'true', perm_supervisor_manage_shifts: 'true', perm_supervisor_view_audit: 'true', perm_supervisor_leave: 'true' });
  const three = await ask('2026-12-09T09:00');
  for (const [method, url, body] of [
    ...reads.map((u) => ['GET', u]), ['POST', '/workers', { employeeCode: 'W9', name: 'x', department: 'x' }], ['PUT', '/workers/W1', { name: 'x' }], ['PUT', '/workers/W1/check', { adult: true }], ['PATCH', '/workers/W1/face', { faceDescriptor: [] }],
    ['DELETE', '/workers/W1'], ['PATCH', `/corrections/${three.body.id}/approve`, {}], ['PATCH', `/corrections/${three.body.id}/reject`, {}], ['GET', '/report/salary?month=2026-12'],
    ['GET', '/settings/payroll-exports'], ['POST', '/settings/payroll-exports', { month: '2026-12' }], ['GET', '/settings/payroll-exports/x/download'], ['POST', '/shifts', { name: 'x', startTime: '09:00', endTime: '17:00' }], ['GET', '/audit'], ['GET', '/advances'], ['GET', '/leave'], ['GET', '/payslips?month=2026-11'],
  ]) assert.equal((await call(method, url, viewer, body)).status, 403, `${method} ${url} is open to any account`);
  assert.equal((await call('GET', '/report/salary?month=2026-12', supervisor)).status, 200);
  assert.equal((await call('GET', '/audit', hr)).status, 200);
  assert.equal(await db.worker.count(), 2);
  console.log('worker privacy: all checks passed');
} finally {
  server.kill();
  await new Promise((r) => server.once('exit', r));
  await db.$disconnect();
  await database.drop();
}
process.exit(0);
