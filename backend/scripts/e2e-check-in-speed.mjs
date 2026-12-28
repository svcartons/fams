/**
 * End to end: a kiosk check-in with the database far away, as it is on the live server. Each trip to
 * it takes 250 ms here. Uses its own throwaway database.
 * Run: cd backend && npm run test:speed
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { farAway } from './lib/farDatabase.mjs';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
const JWT_SECRET = 'speed-test-secret-speed-test-secret-speed';
const PORT = 3014;
const U = `http://127.0.0.1:${PORT}/api`;
const snapshot = `data:image/jpeg;base64,/9j/${'A'.repeat(20000)}`;

const made = await throwawayDatabase('check_in_speed');
const link = await farAway(made.url);
const db = new PrismaClient({ datasources: { db: { url: asCompany(made.url) } } });
const env = { ...process.env, PORT: String(PORT), NODE_ENV: 'test', DATABASE_URL: link.url, JWT_SECRET, BIOMETRIC_ENCRYPTION_KEY: 'test-key' };
delete env.MULTI_COMPANY;
const server = spawn(process.execPath, ['dist/index.js'], { env, stdio: 'ignore' });
const stopped = new Promise((r) => server.on('close', r));
let token;

async function punch(employeeCode, more = {}) {
  const started = Date.now();
  link.trips = 0;
  const r = await fetch(`${U}/attendance`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      employeeCode, eventType: 'auto', method: 'face', confidence: 60, clientEventId: crypto.randomUUID(),
      occurredAt: new Date().toISOString(), snapshot, livenessAttempts: 1, matchDistance: 0.4, threshold: 0.55, livenessEnabled: true, ...more,
    }),
  });
  return { status: r.status, body: await r.json(), ms: Date.now() - started, trips: link.trips };
}
const until = async (what, check) => {
  for (let i = 0; !(await check()); i++) {
    assert.ok(i < 100, what);
    await sleep(100);
  }
};
const photos = async (employeeCode) => {
  const worker = await db.worker.findFirst({ where: { employeeCode } });
  return db.punchSnapshot.count({ where: { workerId: worker.id } });
};
const logged = (employeeCode) => db.auditLog.count({ where: { action: 'Face Recognition', target: { contains: `(${employeeCode})` } } });
const punches = (employeeCode) => db.attendanceEvent.count({ where: { worker: { employeeCode } } });

try {
  for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
    assert.ok(i < 100, 'server did not start');
    await sleep(100);
  }
  await until('no kiosk token', async () => (token = (await db.systemSetting.findFirst({ where: { key: 'sec_kiosk_token' } }))?.value));
  const shift = await db.shift.create({ data: { name: 'Day', startTime: '09:00', endTime: '18:00', capacity: 10 } });
  for (const employeeCode of ['WARM', 'FAR', 'FAR2', 'TWICE', 'LAST']) {
    await db.worker.create({ data: { employeeCode, name: employeeCode, department: 'x', shiftId: shift.id } });
  }
  await db.worker.create({ data: { employeeCode: 'GONE', name: 'GONE', department: 'x', isActive: false } });
  assert.equal((await punch('WARM')).status, 201);

  // Saving the settings empties what the server remembers, so this is a check-in after a quiet spell
  const boss = await db.user.create({ data: { username: 'boss', name: 'Boss', role: 'admin' } });
  const session = `Bearer ${jwt.sign({ id: boss.id, username: 'boss', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' })}`;
  await fetch(`${U}/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: session }, body: '{"ai_auto_retry":"3"}' });
  await sleep(31_000);
  // The first check-ins after a start are the slowest: each database connection is still being set up
  link.delay = 125;
  const quiet = await punch('FAR');
  const busy = await punch('FAR2');
  link.delay = 0;
  console.log(`    after a quiet spell ${quiet.ms} ms (${quiet.trips} packets), right after another ${busy.ms} ms (${busy.trips} packets)`);
  for (const r of [quiet, busy]) {
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.eventType, 'checked-in');
    assert.equal(r.body.worker.name.startsWith('FAR'), true);
  }
  assert.ok(quiet.ms < 2000, `a check-in took ${quiet.ms} ms`);
  assert.ok(busy.ms < 2000, `the next check-in took ${busy.ms} ms`);
  console.log('ok  a check-in is quick with the database far away');

  for (const code of ['FAR', 'FAR2']) {
    await until(`photo of ${code}`, async () => (await photos(code)) === 1);
    await until(`audit entry of ${code}`, async () => (await logged(code)) === 1);
  }
  assert.equal(JSON.stringify(quiet.body).includes('avatarPhoto'), false, 'no face data in the reply');
  console.log('ok  the photo and the audit entry follow');

  // A kiosk that heard nothing sends the same punch again, perhaps while the first is still being saved
  const clientEventId = crypto.randomUUID();
  link.delay = 20;
  const both = await Promise.all([punch('TWICE', { clientEventId }), punch('TWICE', { clientEventId })]);
  link.delay = 0;
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 201]);
  const again = await punch('TWICE', { clientEventId });
  assert.deepEqual([again.status, again.body.syncStatus], [200, 'duplicate']);
  const other = await punch('LAST', { clientEventId });
  assert.equal(other.status, 409, 'a different worker cannot reuse a punch ID');
  assert.equal(await punches('LAST'), 0);
  assert.equal(other.body.worker, undefined);
  assert.equal(await db.auditLog.count({ where: { action: 'PUNCH_REFUSED', target: 'LAST' } }), 1);
  assert.equal(await punches('TWICE'), 1);
  console.log('ok  the same punch sent twice is saved once');

  assert.equal((await punch('GONE')).status, 409);
  assert.equal((await punch('NOBODY')).status, 404);
  assert.equal(await db.auditLog.count({ where: { action: 'PUNCH_REFUSED' } }), 3);
  console.log('ok  refused punches are still refused and logged');

  // What the server remembers must not keep an old tablet working
  const old = token;
  token = (await (await fetch(`${U}/settings/regenerate-kiosk-token`, { method: 'POST', headers: { Authorization: session } })).json()).token;
  const fresh = token;
  token = old;
  assert.equal((await punch('LAST')).status, 403, 'the old token stops at once');
  token = fresh;
  // The server is told to stop straight after its reply: a restart must not lose the photo
  link.delay = 60;
  assert.equal((await punch('LAST')).status, 201, 'the new token works at once');
  server.kill('SIGTERM');
  await stopped;
  assert.equal(await photos('LAST'), 1, 'photo kept');
  assert.equal(await logged('LAST'), 1, 'audit entry kept');
  console.log('ok  a new token replaces the old at once, and a restart loses nothing');
} finally {
  server.kill('SIGKILL');
  link.close();
  await db.$disconnect();
  await made.drop();
}
