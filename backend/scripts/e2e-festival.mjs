/**
 * End to end: the festival plan, at the kiosk and on the owner's screen, with two companies.
 * Needs a throwaway Postgres, as test:isolation does. Run: cd backend && npm run test:festival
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
const { addDays } = require('../dist/modules/festival/rules.js');
const PORT = 3021;
const U = `http://127.0.0.1:${PORT}/api`;

const database = await throwawayDatabase('festival');
Object.assign(process.env, {
  DATABASE_URL: database.url, MULTI_COMPANY: 'true', PORT: String(PORT), NODE_ENV: 'test', LOG_LEVEL: 'error',
  JWT_SECRET: 'festival-test-secret-festival-test-secret', BIOMETRIC_ENCRYPTION_KEY: 'festival-test-key',
});
const { createCompany } = require('../dist/core/createCompany.js');
const { ownerDatabase } = require('../dist/db.js');

const make = async (n) => {
  const id = await createCompany({ name: `Factory ${n}`, username: `boss${n}`, password: `boss-password-${n}`, settings: { weekly_off_days: '' } });
  const db = new PrismaClient({ datasources: { db: { url: asCompany(database.url, id) } } });
  for (const [code, name] of [['W1', 'Asha'], ['W2', 'Ravi'], ['W3', 'Imran']]) await db.worker.create({ data: { employeeCode: code, name: `${name} ${n}`, department: 'Packing' } });
  await db.worker.create({ data: { employeeCode: 'OLD', name: 'Left', department: 'Packing', isActive: false } });
  return { db, kiosk: (await db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } })).value };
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
  for (const [n, c] of [[1, one], [2, two]]) {
    const login = await call('POST', '/auth/login', null, { username: `boss${n}`, password: `boss-password-${n}` });
    assert.equal(login.status, 200, JSON.stringify(login));
    c.admin = login.body.token;
  }

  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const day = (n) => addDays(today, n);
  const ask = async (c, code) => (await call('GET', `/festival/question?employeeCode=${code}`, c.kiosk)).body;
  const checkIn = (c, employeeCode) => call('POST', '/attendance', c.kiosk, { employeeCode, eventType: 'auto', method: 'face', confidence: 90, clientEventId: `${c === one ? 1 : 2}-${employeeCode}` });

  // No plan: nothing to ask, and the screen says how many workers there are
  assert.deepEqual(await ask(one, 'W1'), { plan: null });
  assert.deepEqual((await call('GET', '/festival', one.admin)).body, { today, plan: null, workerCount: 3 });

  // Who may do what
  const start = { name: 'Pongal', closedFrom: day(5), closedTo: day(6), needed: 2 };
  assert.equal(await status('POST', '/festival/plan', one.kiosk, start), 403);
  assert.equal(await status('GET', '/festival', one.kiosk), 403);
  assert.equal(await status('GET', '/festival', null), 401);
  assert.equal(await status('GET', '/festival/question?employeeCode=W1', one.admin), 403, 'only a kiosk asks');
  await one.db.user.create({ data: { username: 'sup1', name: 'Supervisor', role: 'supervisor', passwordHash: await require('bcryptjs').hash('sup-password-123', 4) } });
  await ownerDatabase.login.create({ data: { username: 'sup1', companyId: (await one.db.user.findFirst({ where: { username: 'sup1' } })).companyId } });
  const supervisor = (await call('POST', '/auth/login', null, { username: 'sup1', password: 'sup-password-123' })).body.token;
  assert.equal((await call('GET', '/festival', supervisor)).body.error, 'Admin access required');

  assert.equal(await status('POST', '/festival/plan', one.admin, { ...start, closedFrom: today }), 400);
  const both = await Promise.all([1, 2].map(() => status('POST', '/festival/plan', one.admin, start)));
  assert.deepEqual(both.sort(), [201, 409], 'two starts at once make one plan');

  // The first company's plan is not the second's, though the server remembers plans
  const q = await ask(one, 'W1');
  assert.equal(q.plan.name, 'Pongal');
  assert.equal(q.answer, null);
  assert.deepEqual([q.lastDays[0], q.lastDays.at(-1), q.backDays[0]], [today, day(4), day(7)]);
  assert.deepEqual(await ask(two, 'W1'), { plan: null });
  assert.deepEqual(await ask(one, 'OLD'), { plan: null });
  assert.deepEqual(await ask(one, 'NOPE'), { plan: null });

  // An answer needs a check-in first, and the right plan
  const say = (c, employeeCode, a) => call('POST', '/festival/answer', c.kiosk, { planId: q.plan.id, employeeCode, ...a });
  const going = { going: true, lastDay: day(3), backDay: day(9) };
  assert.equal((await say(one, 'W1', going)).status, 409, 'no check-in yet');
  const punch = await checkIn(one, 'W1');
  assert.equal(punch.status, 201, JSON.stringify(punch.body));
  assert.equal(punch.body.eventType, 'checked-in');
  assert.equal((await say(one, 'W1', { ...going, lastDay: day(5) })).status, 400);
  assert.equal((await say(one, 'W1', going)).status, 200);
  assert.deepEqual((await ask(one, 'W1')).answer, going);
  assert.equal((await say(one, 'W1', { going: true, lastDay: day(3), backDay: null })).body.answer.backDay, null, 'may change it, and may not know');
  assert.equal((await say(one, 'W1', going)).status, 200);
  await checkIn(two, 'W1');
  assert.equal((await say(two, 'W1', going)).status, 409, 'another company cannot answer this plan');

  // The owner's screen, and answers the owner records
  const screen = async () => (await call('GET', '/festival', one.admin)).body;
  const who = async (code) => (await screen()).workers.find((w) => w.employeeCode === code);
  assert.equal((await screen()).workers.length, 3);
  assert.deepEqual((await who('W1')).answer, going);
  assert.equal((await who('W2')).answer, null);
  const set = (c, code, a) => call('PUT', `/festival/plan/${q.plan.id}/workers/${code}`, c.admin, a);
  assert.equal((await set(one, 'W2', { going: false })).status, 200);
  assert.equal((await who('W2')).answer.going, false);
  assert.equal((await set(one, 'NOPE', { going: false })).status, 404);
  assert.equal((await set(two, 'W2', { going: false })).status, 404);
  assert.equal(await status('PATCH', `/festival/plan/${q.plan.id}`, two.admin, { needed: 1 }), 404);
  assert.equal(await status('PATCH', `/festival/plan/${q.plan.id}`, one.admin, { needed: 3 }), 200);
  assert.equal((await screen()).plan.needed, 3);
  assert.equal((await call('GET', '/festival', two.admin)).body.plan, null);

  // Closed days not yet in the holiday calendar are offered once
  assert.deepEqual((await screen()).holidaysToAdd, [day(5), day(6)]);
  assert.deepEqual((await call('POST', '/leave/holidays', one.admin, { dates: [day(5), day(6)], name: 'Pongal', paid: false })).body, { added: 2 });
  assert.deepEqual((await screen()).holidaysToAdd, []);
  assert.equal((await screen()).days.filter((d) => d.closed).length, 2);

  // Move the plan into the past: a check-in or hours after the closure mean the worker is back
  await one.db.festivalPlan.updateMany({ data: { askFrom: day(-20), closedFrom: day(-8), closedTo: day(-6) } });
  await one.db.festivalAnswer.updateMany({ where: { going: true }, data: { lastDay: day(-9), backDay: day(-2) } });
  assert.equal((await who('W1')).returned, true, 'checked in today');
  assert.equal((await who('W3')).returned, false);
  const w3 = await one.db.worker.findFirst({ where: { employeeCode: 'W3' } });
  await one.db.dailyOverride.create({ data: { workerId: w3.id, date: day(-1), hours: 8 } });
  assert.equal((await who('W3')).returned, true, 'marked present by hand');
  assert.equal((await set(one, 'W1', { going: true, backDay: day(2) })).body.answer.lastDay, day(-9));

  // Ending it stops the question at once, and another can start
  assert.equal(await status('POST', `/festival/plan/${q.plan.id}/end`, one.admin), 200);
  assert.equal(await status('POST', `/festival/plan/${q.plan.id}/end`, one.admin), 404);
  assert.deepEqual(await ask(one, 'W1'), { plan: null });
  assert.equal((await say(one, 'W1', going)).status, 409);
  assert.equal(await status('POST', '/festival/plan', one.admin, start), 201);
  assert.equal((await ask(one, 'W1')).answer, null, 'a new plan starts empty');

  // Clearing all data clears plans too
  assert.equal(await status('POST', '/settings/factory-reset', one.admin), 200);
  assert.equal(await one.db.festivalPlan.count(), 0);
  assert.equal(await one.db.festivalAnswer.count(), 0);

  const actions = (await one.db.auditLog.findMany({ where: { action: { startsWith: 'Festival' } } })).map((a) => a.action);
  assert.deepEqual([...new Set(actions)].sort(), ['Festival Answer Set', 'Festival Plan Ended', 'Festival Plan Started']);
  console.log('festival plan end to end checks passed');
} finally {
  server.kill();
  await Promise.all([one.db, two.db, ownerDatabase].map((c) => c.$disconnect()));
  await database.drop();
}
