/**
 * End to end: a worker answers about an advance, with two companies.
 * Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:agreement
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
const PORT = 3022;
const U = `http://127.0.0.1:${PORT}/api`;

const database = await throwawayDatabase('agreement');
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error',
  JWT_SECRET: 'agreement-test-secret-agreement-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'agreement-test-key',
});
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');
const { companyById } = require('../dist/core/registry.js');
const { runAsCompany } = require('../dist/core/tenant.js');
const { clearPaidAdvancePhotos } = require('../dist/utils/advancePhotos.js');

const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}`, settings: { payroll_tax_rate: '0', weekly_off_days: '' } });
  const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } });
  const worker = await db.worker.create({ data: { employeeCode: 'W1', name: `Asha ${n}`, department: 'Packing', dailyWage: 1000 } });
  return { id, db, worker, kiosk: (await db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } })).value };
};
const one = await make(1);
const two = await make(2);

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
  const status = async (...args) => (await call(...args)).status;
  const login = async (username, password) => (await call('POST', '/auth/login', null, { username, password })).body.token;
  one.admin = await login('boss1', 'boss-password-1');
  two.admin = await login('boss2', 'boss-password-2');
  await one.db.user.create({ data: { username: 'sup1', name: 'Supervisor', role: 'supervisor', passwordHash: await require('bcryptjs').hash('sup-password-123', 4) } });
  await ownerDatabase.login.create({ data: { username: 'sup1', companyId: one.id } });
  const supervisor = await login('sup1', 'sup-password-123');

  for (const date of ['2026-10-05', '2026-10-06', '2026-10-07']) {
    await one.db.dailyOverride.create({ data: { workerId: one.worker.id, date, hours: 8, regularHours: 8, overtimeHours: 0 } });
  }
  const give = async (body) => (await call('POST', '/advances', one.admin, { employeeCode: 'W1', date: '2026-10-01', ...body })).body;
  const salary = async () => (await call('GET', '/report/salary?month=2026-10', one.admin)).body.records.find((r) => r.employeeCode === 'W1');
  const list = async (token = one.admin) => (await call('GET', '/advances', token)).body;
  const photo = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

  const first = await give({ amount: 2000, monthlyDeduction: 500 });
  const second = await give({ amount: 1000.5, date: '2026-10-02' });
  assert.equal(first.answer, null);
  const before = await salary();
  const yes = { agreed: true, totalOwed: 3000.5, language: 'hi', confidence: 82, liveCheck: true, snapshot: photo };
  const say = (id, body, token = one.admin) => status('POST', `/advances/${id}/answer`, token, { ...yes, ...body });

  // Who may ask
  assert.equal(await say(first.id, {}, null), 401);
  assert.equal(await say(first.id, {}, one.kiosk), 403);
  assert.equal(await say(first.id, {}, supervisor), 403);
  assert.equal(await say(first.id, {}, two.admin), 404, 'another company');
  // What is refused
  for (const bad of [{ agreed: 'yes' }, { language: 'xx' }, { snapshot: null }, { snapshot: 'data:text/html;base64,x' }]) {
    assert.equal(await say(first.id, bad), 400, JSON.stringify(bad));
  }
  assert.equal(await say(first.id, { totalOwed: 2000 }), 409, 'the worker saw another total');
  assert.equal(await say(first.id, { cut: { monthly: 500, once: 0 } }), 409, 'the worker saw another cut');
  assert.equal(await say(first.id, { cut: null }), 409, 'the worker was not told of the other advance');
  assert.equal(await say('nope', {}), 404);
  assert.equal(await one.db.advanceAgreement.count(), 0);

  // No, then yes; a yes is final
  assert.equal(await say(first.id, { agreed: false }), 201);
  assert.equal((await list()).find((a) => a.id === first.id).answer.agreed, false);
  assert.equal((await call('GET', `/advances/${first.id}/answer`, one.admin)).body.cut, null, 'an older page showed no total');
  const seen = { cut: { monthly: 500, once: 1000.5 } };
  const both = await Promise.all([say(first.id, seen), say(first.id, seen)]);
  assert.deepEqual(both.sort(), [201, 409], 'two yeses at once make one');
  assert.equal(await say(first.id, { agreed: false }), 409, 'a yes cannot be overwritten');
  const shown = (await list()).find((a) => a.id === first.id);
  assert.equal(shown.answer.agreed, true);
  assert.ok(!JSON.stringify(await list()).includes('base64'), 'the list carries no photos');
  assert.equal((await list(supervisor)).find((a) => a.id === first.id).answer.agreed, true);
  assert.equal((await list()).find((a) => a.id === second.id).answer, null);

  // The record, with its photo encrypted where it is stored
  const record = await call('GET', `/advances/${first.id}/answer`, one.admin);
  const { image, amount, monthlyDeduction, totalOwed, language, askedBy } = record.body;
  assert.deepEqual({ image, amount, monthlyDeduction, totalOwed, language, askedBy }, { image: photo, amount: 2000, monthlyDeduction: 500, totalOwed: 3000.5, language: 'hi', askedBy: 'boss1' });
  assert.deepEqual(record.body.cut, { monthly: 500, once: 1000.5 });
  const stored = await one.db.advanceAgreement.findFirst({ where: { agreed: true } });
  assert.ok(stored.image.startsWith('enc:v1:'));
  assert.equal(await status('GET', `/advances/${first.id}/answer`, supervisor), 403);
  assert.equal(await status('GET', `/advances/${first.id}/answer`, two.admin), 404);
  assert.equal(await status('GET', `/advances/${second.id}/answer`, one.admin), 404);

  // Pay is the same as before anyone was asked, even after a no
  assert.equal(await say(second.id, { agreed: false }), 201);
  assert.deepEqual(await salary(), before);
  for (const action of ['Advance Agreed', 'Advance Refused']) assert.ok(await one.db.auditLog.findFirst({ where: { action } }), action);

  // Photos go once the advance is paid back; the written answer stays
  const clear = async () => runAsCompany(await companyById(one.id), () => clearPaidAdvancePhotos());
  const photos = () => one.db.advanceAgreement.count({ where: { image: { not: null } } });
  await clear();
  assert.equal(await photos(), 3);
  await one.db.advanceRepayment.create({ data: { advanceId: second.id, period: '2026-10', amount: 1000.5 } });
  await clear();
  assert.equal(await photos(), 2, 'only the paid advance loses its photo');
  assert.equal(await say(second.id, { totalOwed: 2000 }), 409, 'nothing to agree once paid back');
  assert.equal((await call('GET', `/advances/${second.id}/answer`, one.admin)).body.image, null);

  // A removed worker's photos go too
  assert.equal(await status('DELETE', '/workers/W1', one.admin), 200);
  assert.equal(await photos(), 0);
  assert.equal(await one.db.advanceAgreement.count(), 3);

  console.log('advance agreement end to end checks passed');
} finally {
  server.kill();
  await Promise.all([one.db, two.db, ownerDatabase].map((d) => d.$disconnect()));
  await database.drop();
}
