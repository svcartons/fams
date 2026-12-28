/**
 * End to end: recording punches, live and from the offline queue. Wipes attendance data, so use a throwaway database.
 * Run: cd backend && npm run build && DATABASE_URL=... JWT_SECRET=... node scripts/e2e-punches.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { asCompany } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
// The test's own setup and checks act as company 1; the server sets the company itself
const db = new PrismaClient({ datasources: { db: { url: asCompany(process.env.DATABASE_URL) } } });
const PORT = 3012;
const U = `http://127.0.0.1:${PORT}/api`;
const CODES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10'];

await db.punchSnapshot.deleteMany();
await db.user.upsert({ where: { id: 'e2e-admin' }, update: {}, create: { id: 'e2e-admin', username: 'e2e-admin', name: 'Admin', role: 'admin' } });
await db.attendanceEvent.deleteMany();
await db.manualCorrection.deleteMany();
await db.worker.deleteMany({ where: { employeeCode: { in: CODES } } });
for (const employeeCode of CODES) {
  await db.worker.create({ data: { employeeCode, name: `Punch ${employeeCode}`, department: 'x', isActive: employeeCode !== 'P2' } });
}

// Every punch below has to fall on one Indian calendar date, whatever hour the script runs
const IST = 330 * 60_000;
const istNow = new Date(Date.now() + IST);
const early = istNow.getUTCHours() * 60 + istNow.getUTCMinutes() < 90;
const base = early
  ? Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate() - 1, 12) - IST
  : Date.now();
const ago = (min) => new Date(base - min * 60_000).toISOString();

const server = spawn('node', ['dist/index.js'], { env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' }, stdio: ['ignore', 'ignore', 'inherit'] });
try {
  for (let i = 0; ; i++) {
    if (await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)) break;
    assert.ok(i < 100, 'server did not start');
    await sleep(100);
  }
  const call = async (path, { token, body, method } = {}) => {
    const r = await fetch(U + path, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  await db.systemSetting.deleteMany({ where: { key: 'sec_kiosk_token' } });
  const starts = await Promise.all(Array.from({ length: 8 }, () => call('/settings/kiosk-bootstrap')));
  for (const response of starts) assert.equal(response.status, 200, response.body?.error);
  const bootstrap = starts[0]; const kiosk = bootstrap.body.token;
  assert.ok(starts.every(response => response.body.token === kiosk), 'concurrent first starts must share one token');
  assert.ok(kiosk, 'kiosk token');
  await db.user.upsert({ where: { username: 'e2e-admin' }, update: {}, create: {
    id: 'e2e-admin', username: 'e2e-admin', name: 'Test admin', role: 'admin',
  } });
  const admin = jwt.sign({ id: 'e2e-admin', username: 'e2e-admin', role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const punch = (extra) => call('/attendance', { token: kiosk, body: { employeeCode: 'P1', eventType: 'auto', method: 'face', confidence: 90, ...extra } });

  const first = await punch({ occurredAt: ago(60) });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  assert.equal(first.body.eventType, 'checked-in');
  const soon = await punch({ occurredAt: ago(59) });
  assert.equal(soon.status, 200);
  assert.equal(soon.body.syncStatus, 'duplicate');
  const out = await punch({ occurredAt: ago(40) });
  assert.equal(out.status, 201);
  assert.equal(out.body.eventType, 'checked-out');
  assert.deepEqual(await punch({ eventType: 'checked-out', occurredAt: ago(30) }), { status: 400, body: { error: 'Worker is already checked-out' } });
  assert.deepEqual(await punch({ employeeCode: 'NOPE' }), { status: 404, body: { error: 'Worker not found' } });
  assert.equal((await punch({ eventType: 'nap' })).status, 400);
  assert.equal((await punch({ occurredAt: new Date(Date.now() + 10 * 60_000).toISOString() })).status, 400);
  assert.equal((await punch({ method: 'manual' })).status, 403);

  const id = `p-${Date.now()}`;
  assert.equal((await punch({ occurredAt: ago(20), clientEventId: id })).status, 201);
  const resent = await punch({ occurredAt: ago(20), clientEventId: id });
  assert.equal(resent.status, 200);
  assert.equal(resent.body.syncStatus, 'duplicate');

  if (!early) {
    const live = (await call('/attendance/live', { token: admin })).body;
    assert.equal(live.find((w) => w.id === 'P1').status, 'checked-in');
  }

  // Offline queue
  const bulk = (events) => call('/attendance/bulk-sync', { token: kiosk, body: { events } });
  const queued = (employeeCode, eventType, min, n) => ({ employeeCode, eventType, timestamp: ago(min), clientEventId: `${id}-${n}` });
  const synced = await bulk([queued('P3', 'auto', 55, 1), { ...queued('P1', 'auto', 20, 2), clientEventId: id }, queued('NOPE', 'auto', 50, 3)]);
  assert.equal(synced.status, 200);
  const byIndex = [...synced.body.results].sort((a, b) => a.index - b.index).map((r) => r.status);
  assert.deepEqual(byIndex, ['merged', 'skipped', 'rejected']);
  assert.equal(synced.body.rejected, 1);

  assert.equal((await punch({ employeeCode: 'P3', clientEventId: id })).status, 409);
  assert.equal((await punch({ employeeCode: 'P3', clientEventId: id, occurredAt: ago(55) })).status, 409,
    'a nearby punch must not hide a cross-worker ID conflict');
  const conflict = await bulk([{ ...queued('P3', 'auto', 20, 3), clientEventId: id }]);
  assert.equal(conflict.body.results[0].status, 'rejected');
  const race = { employeeCode: 'P1', clientEventId: id + '-race', occurredAt: ago(5) };
  const concurrent = await Promise.all([punch(race), punch(race)]);
  assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 201]);
  assert.equal(await db.attendanceEvent.count({ where: { clientEventId: race.clientEventId } }), 1);

  // Offline sync refuses a repeat just as the live route does
  const repeat = await bulk([queued('P4', 'checked-in', 15, 4), queued('P4', 'checked-in', 10, 5)]);
  assert.deepEqual(repeat.body.results.map((r) => r.status), ['merged', 'rejected']);

  const stored = (employeeCode) => db.attendanceEvent.findMany({ where: { worker: { employeeCode } }, orderBy: { timestamp: 'asc' } });
  const refusals = (target) => db.auditLog.findMany({ where: { action: 'PUNCH_REFUSED', target }, orderBy: { createdAt: 'asc' } });

  // A deactivated worker is refused, live and offline, and both are logged with the punch time
  const logged = (await refusals('P2')).length;
  assert.deepEqual(await punch({ employeeCode: 'P2', occurredAt: ago(30) }), { status: 409, body: { error: 'Worker is deactivated' } });
  assert.equal((await refusals('P2')).length, logged + 1);
  const late = queued('P2', 'auto', 25, 6);
  assert.equal((await bulk([late])).body.results[0].status, 'rejected');
  assert.ok((await refusals('P2')).at(-1).details.includes(late.timestamp));

  // Two requests for one worker at the same moment store one punch
  const pair = await Promise.all([punch({ employeeCode: 'P5', occurredAt: ago(30) }), punch({ employeeCode: 'P5', occurredAt: ago(30) })]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 201]);
  assert.equal((await stored('P5')).length, 1);

  // Lunch: ignored within the cooldown, then started and ended by the next scan
  const lunch = (min, eventType) => punch({ employeeCode: 'P6', eventType, occurredAt: ago(min) });
  assert.equal((await lunch(40, 'auto')).status, 201);
  assert.equal((await lunch(39, 'lunch-break')).body.syncStatus, 'duplicate');
  assert.equal((await stored('P6')).length, 1);
  const started = await lunch(30, 'lunch-break');
  assert.equal(started.status, 201, JSON.stringify(started.body));
  assert.equal(started.body.lunch, 'started');
  const ended = await lunch(25, 'auto');
  assert.equal(ended.body.eventType, 'checked-in');
  assert.equal(ended.body.lunch, 'ended');

  // An offline punch that arrives after a later one is saved and flagged
  assert.equal((await punch({ employeeCode: 'P7', occurredAt: ago(20) })).status, 201);
  assert.equal((await bulk([queued('P7', 'auto', 50, 7)])).body.results[0].status, 'merged');
  const [older] = await stored('P7');
  assert.equal(older.reviewStatus, 'pending');
  assert.ok(older.reviewReasons.includes('out_of_order'));

  // Punches remember the shift they were made under; no shift assigned means 9 to 5
  assert.deepEqual([first.body.shiftStart, first.body.shiftEnd], ['09:00', '17:00']);

  // A shift left open too long is flagged once, and cannot be accepted without its check-out
  const stale = await punch({ employeeCode: 'P8', occurredAt: new Date(Date.now() - 40 * 3600000).toISOString() });
  assert.equal(stale.status, 201, JSON.stringify(stale.body));
  await db.attendanceEvent.update({ where: { id: stale.body.id }, data: { reviewStatus: 'none', reviewReasons: null } });
  const { flagForgottenCheckouts } = require('../dist/modules/punches/jobs.js');
  const others = await flagForgottenCheckouts();
  assert.ok(others >= 1);
  const flagged = await db.attendanceEvent.findUnique({ where: { id: stale.body.id } });
  assert.equal(flagged.reviewStatus, 'pending');
  assert.equal(flagged.reviewReasons, 'no_checkout');
  assert.equal((await call(`/review/${stale.body.id}/accept`, { token: admin, method: 'POST' })).status, 409);
  assert.equal(await flagForgottenCheckouts(), 0);

  // A shift still open from before midnight shows as checked in
  await db.attendanceEvent.create({ data: { workerId: (await db.worker.findFirst({ where: { employeeCode: 'P3' } })).id, eventType: 'lunch-break', timestamp: new Date(), workDate: '2000-01-01' } });
  const board = (await call('/attendance/live', { token: admin })).body;
  assert.equal(board.find((w) => w.id === 'P3').status, 'lunch-break');
  assert.equal((await call('/dashboard', { token: admin })).status, 200);
  assert.equal((await call('/workers/P3/summary', { token: admin })).status, 200);

  // Approving the missing check-out clears the flag; a correction that breaks the order is refused
  const p9 = await db.worker.findFirst({ where: { employeeCode: 'P9' } });
  const hoursAgo = (n) => new Date(Date.now() - n * 3600000);
  const pastDate = new Date(Date.now() - 3 * 86400000 + IST).toISOString().slice(0, 10);
  const pastAt = (hm) => new Date(`${pastDate}T${hm}:00+05:30`);
  const forgotten = await db.attendanceEvent.create({ data: { workerId: p9.id, eventType: 'checked-in', timestamp: pastAt('09:00'), workDate: pastDate, shiftStart: '09:00', shiftEnd: '17:00' } });
  assert.equal(await flagForgottenCheckouts(), 1);
  const correction = (eventType, correctedTime) => db.manualCorrection.create({ data: { workerId: p9.id, requestedBy: 'e2e', reason: 'x', eventType, correctedTime, status: 'pending' } });
  const approve = (id) => call(`/corrections/${id}/approve`, { token: admin, method: 'PATCH' });
  const fix = await correction('checked-out', pastAt('17:00'));
  const fixed = await approve(fix.id);
  assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
  assert.equal((await db.attendanceEvent.findUnique({ where: { id: forgotten.id } })).reviewStatus, 'accepted');
  const applied = await db.attendanceEvent.findFirst({ where: { workerId: p9.id, method: 'manual' } });
  assert.equal(applied.workDate, forgotten.workDate);
  assert.deepEqual([applied.shiftStart, applied.shiftEnd], ['09:00', '17:00']);
  assert.equal((await punch({ employeeCode: 'P9', occurredAt: hoursAgo(0.2).toISOString() })).status, 201);
  const wrong = await correction('checked-in', hoursAgo(0.1));
  assert.deepEqual(await approve(wrong.id), { status: 400, body: { error: 'Worker is already checked in at that time' } });
  assert.equal((await db.manualCorrection.findUnique({ where: { id: wrong.id } })).status, 'pending');

  // Moving a worker to another shift does not re-price a day already worked
  const shift = await db.shift.create({ data: { name: `e2e night ${Date.now()}`, startTime: '20:00', endTime: '06:00', capacity: 5 } });
  await db.worker.update({ where: { id: p9.id }, data: { shiftId: shift.id, dailyWage: 800, overtimeRate: 100 } });
  const salary = await call(`/report/salary?month=${pastDate.slice(0, 7)}`, { token: admin });
  assert.equal(salary.status, 200, JSON.stringify(salary.body));
  const worked = salary.body.records.find((r) => r.employeeCode === 'P9').dailyBreakdown.find((d) => d.date === pastDate);
  assert.deepEqual([worked.regularHours, worked.overtimeHours], [8, 0]);
  assert.equal((await call(`/report/daily?date=${pastDate}`, { token: admin })).status, 200);
  assert.equal((await call(`/report/month-summary?month=${pastDate.slice(0, 7)}`, { token: admin })).status, 200);
  await db.worker.update({ where: { id: p9.id }, data: { shiftId: null } });
  await db.shift.delete({ where: { id: shift.id } });

  // A back-dated night is added under the shift the worker was on then
  const p10 = await db.worker.findFirst({ where: { employeeCode: 'P10' } });
  const nightAt = (daysAgo, hm) => new Date(`${new Date(Date.now() - daysAgo * 86400000 + IST).toISOString().slice(0, 10)}T${hm}:00+05:30`);
  for (const [eventType, timestamp] of [['checked-in', nightAt(6, '20:00')], ['checked-out', nightAt(5, '04:00')]]) {
    await db.attendanceEvent.create({ data: { workerId: p10.id, eventType, timestamp, workDate: nightAt(6, '12:00').toISOString().slice(0, 10), shiftStart: '20:00', shiftEnd: '04:00' } });
  }
  const missed = await db.manualCorrection.create({ data: { workerId: p10.id, requestedBy: 'e2e', reason: 'x', eventType: 'checked-in', correctedTime: nightAt(4, '20:00'), status: 'pending' } });
  assert.equal((await approve(missed.id)).status, 200);
  const added = await db.attendanceEvent.findFirst({ where: { workerId: p10.id, method: 'manual' } });
  assert.deepEqual([added.shiftStart, added.shiftEnd], ['20:00', '04:00']);

  assert.equal((await bulk([{ ...queued('P1', 'checked-in', 12, 'manual'), method: 'manual' }])).body.results[0].status, 'rejected');
  console.log('punches e2e passed');
} finally {
  server.kill();
  await db.$disconnect();
}
