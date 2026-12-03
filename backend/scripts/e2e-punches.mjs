/**
 * End to end: recording punches, live and from the offline queue. Wipes attendance data, so use a throwaway database.
 * Run: cd backend && npm run build && DATABASE_URL=... JWT_SECRET=... node scripts/e2e-punches.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
const db = new PrismaClient();
const PORT = 3012;
const U = `http://127.0.0.1:${PORT}/api`;
const CODES = ['P1', 'P2', 'P3'];

await db.punchSnapshot.deleteMany();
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

const server = spawn('node', ['dist/index.js'], { env: { ...process.env, PORT: String(PORT), NODE_ENV: 'development' }, stdio: 'ignore' });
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
  const kiosk = (await call('/settings/kiosk-bootstrap')).body.token;
  assert.ok(kiosk, 'kiosk token');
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
  assert.deepEqual(await punch({ eventType: 'checked-out', occurredAt: ago(30) }), { status: 400, body: { error: 'Worker is already checked-out today' } });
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
  assert.deepEqual(byIndex, ['merged', 'skipped', 'failed']);

  // QUIRK: offline sync saves a repeated check-in that the live route would refuse
  const repeat = await bulk([queued('P3', 'checked-in', 15, 4), queued('P3', 'checked-in', 10, 5)]);
  assert.deepEqual(repeat.body.results.map((r) => r.status), ['merged', 'merged']);

  // QUIRK: a deactivated worker can still punch
  assert.equal((await punch({ employeeCode: 'P2', occurredAt: ago(30) })).status, 201);

  console.log('punches e2e passed');
} finally {
  server.kill();
  await db.$disconnect();
}
