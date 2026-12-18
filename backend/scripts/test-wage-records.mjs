/**
 * Wage records survive: a worker with no enrolled face can be paid through manual attendance,
 * and removing a worker keeps their pay for the months they worked. Runs the real server against
 * a throwaway database made through TEST_PG.
 * Run: cd backend && npm run build && node scripts/test-wage-records.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const database = await throwawayDatabase('wage_records');
const db = new PrismaClient({ datasources: { db: { url: asCompany(database.superuserUrl) } } });
const PORT = 3019;
const U = `http://127.0.0.1:${PORT}/api`;
const password = randomBytes(12).toString('base64url');
const server = spawn('node', ['dist/index.js'], {
  env: { ...process.env, DATABASE_URL: database.url, JWT_SECRET: randomBytes(32).toString('hex'), PORT: String(PORT), TZ: 'UTC' },
  stdio: 'ignore',
});

try {
  await db.user.create({ data: { username: 'wr-admin', name: 'wr-admin', role: 'admin', passwordHash: bcrypt.hashSync(password, 4) } });
  await db.login.create({ data: { username: 'wr-admin', companyId: 1 } }).catch(() => {});
  for (let i = 0; ; i++) {
    if (await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)) break;
    assert.ok(i < 150, 'server did not start');
    await sleep(100);
  }
  const { token } = await (await fetch(`${U}/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'wr-admin', password }),
  })).json();
  assert.ok(token, 'admin signs in');
  const call = async (path, method = 'GET', body) => {
    const r = await fetch(U + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const salary = async (code) => (await call('/report/salary?month=2026-11')).body.records.find((r) => r.employeeCode === code);
  const ist = (s) => new Date(s.replace(' ', 'T') + ':00+05:30').toISOString();

  // No face for any of them; 9 to 5 (no shift); 800 a day. 10–12 November 2026 are Tuesday to Thursday.
  for (const code of ['WR1', 'WR2', 'WR3']) {
    assert.equal((await call('/workers', 'POST', { employeeCode: code, name: code, department: 'Packing', dailyWage: 800, overtimeRate: 100 })).status, 201);
  }
  assert.equal((await db.worker.findFirst({ where: { employeeCode: 'WR1' } })).faceDescriptor, null);

  // 1. No face: a day added by hand (check-in and check-out corrections, approved) and a day marked present
  for (const [eventType, when] of [['checked-in', '2026-11-10 09:00'], ['checked-out', '2026-11-10 17:00']]) {
    const asked = await call('/corrections', 'POST', { employeeCode: 'WR1', eventType, correctedTime: ist(when), reason: 'Kiosk could not see the face' });
    assert.equal(asked.status, 201, JSON.stringify(asked.body));
    const approved = await call(`/corrections/${asked.body.id}/approve`, 'PATCH');
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
  }
  assert.equal((await call('/report/salary/override/bulk', 'POST', { date: '2026-11-11', employeeCodes: ['WR1', 'WR3'], reason: 'Kiosk off' })).status, 200);
  const wr1 = await salary('WR1');
  assert.equal(wr1.daysPresent, 2);
  assert.equal(wr1.salary, 1600);

  // 2. Removing a worker keeps what they were owed for the month
  await db.attendanceEvent.createMany({ data: [
    { workerId: (await db.worker.findFirst({ where: { employeeCode: 'WR2' } })).id, eventType: 'checked-in', method: 'face', timestamp: new Date(ist('2026-11-10 09:00')), workDate: '2026-11-10' },
    { workerId: (await db.worker.findFirst({ where: { employeeCode: 'WR2' } })).id, eventType: 'checked-out', method: 'face', timestamp: new Date(ist('2026-11-10 17:00')), workDate: '2026-11-10' },
  ] });
  assert.equal((await call('/report/salary/override', 'POST', { employeeCode: 'WR2', date: '2026-11-12', hours: 8, reason: 'Paper register' })).status, 200);
  const before = await salary('WR2');
  assert.equal(before.salary, 1600);
  const wr3Before = await salary('WR3');
  assert.equal(wr3Before.salary, 800);

  for (const code of ['WR2', 'WR3']) assert.equal((await call(`/workers/${code}`, 'DELETE')).status, 200);
  const after = await salary('WR2');
  assert.ok(after, 'a removed worker who punched still appears');
  assert.equal(after.isActive, false);
  assert.equal(after.salary, before.salary);
  assert.equal(after.daysPresent, before.daysPresent);

  // 3. ...also when their only days were set by hand (marked present, no punches)
  const wr3 = await salary('WR3');
  assert.ok(wr3, 'a removed worker paid only through set hours still appears');
  assert.equal(wr3.salary, 800);

  // The records themselves are still there
  const wr2Id = (await db.worker.findFirst({ where: { employeeCode: 'WR2' } })).id;
  assert.equal(await db.attendanceEvent.count({ where: { workerId: wr2Id } }), 2);
  assert.equal(await db.dailyOverride.count({ where: { workerId: wr2Id } }), 1);

  console.log('wage record checks passed');
} finally {
  server.kill();
  await db.$disconnect();
  await database.drop();
}
