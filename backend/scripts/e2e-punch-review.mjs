/**
 * End to end: punch photos, flags, refused punches. Wipes attendance data, so use a throwaway database.
 * Run: cd backend && npm run build && DATABASE_URL=... node scripts/e2e-punch-review.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const db = new PrismaClient();
const PORT = 3011;
const U = `http://127.0.0.1:${PORT}/api`;
const JPEG = 'data:image/jpeg;base64,' + 'abcd'.repeat(50);

const alerts = [];
const hook = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => { alerts.push(body); res.end('ok'); });
});
await new Promise((r) => hook.listen(0, '127.0.0.1', r));

const settings = {
  notif_channel: 'webhook',
  notif_webhook_url: `http://127.0.0.1:${hook.address().port}/`,
  notif_spoof_attempt: 'true',
  notif_quiet_hours: 'false',
};
for (const [key, value] of Object.entries(settings)) {
  await db.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
}
await db.punchSnapshot.deleteMany();
await db.attendanceEvent.deleteMany();
await db.worker.deleteMany({ where: { employeeCode: { in: ['R1', 'R2'] } } });
const w1 = await db.worker.create({ data: { employeeCode: 'R1', name: 'Review One', department: 'x' } });
await db.worker.create({ data: { employeeCode: 'R2', name: 'Review Two', department: 'x' } });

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
  const ago = (min) => new Date(Date.now() - min * 60_000).toISOString();
  const punch = (extra) => call('/attendance', { token: kiosk, body: { employeeCode: 'R1', eventType: 'auto', method: 'face', confidence: 60, ...extra } });

  // A punch that passed on the second try keeps an encrypted photo and waits for review
  const first = await punch({ occurredAt: ago(30), snapshot: JPEG, livenessAttempts: 2, matchDistance: 0.3, threshold: 0.55, livenessEnabled: true });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const event = await db.attendanceEvent.findUnique({ where: { id: first.body.id }, include: { snapshot: true } });
  assert.equal(event.reviewStatus, 'pending');
  assert.equal(event.reviewReasons, 'retried');
  assert.equal(event.livenessAttempts, 2);
  assert.equal(event.snapshot.kind, 'punch');
  assert.ok(event.snapshot.image.startsWith('enc:v1:'), 'photo is encrypted');

  // A repeat within 3 minutes stores no second photo
  const again = await punch({ occurredAt: ago(29), snapshot: JPEG });
  assert.equal(again.body.syncStatus, 'duplicate');
  assert.equal(await db.punchSnapshot.count(), 1);

  // A bad photo never blocks a punch
  const noPhoto = await punch({ occurredAt: ago(20), snapshot: 'data:image/png;base64,x' });
  assert.equal(noPhoto.status, 201);
  assert.equal(await db.punchSnapshot.count(), 1);

  // Offline punches carry their photo and flags; skipped ones store nothing
  const bulk = await call('/attendance/bulk-sync', { token: kiosk, body: { events: [
    { employeeCode: 'R2', eventType: 'auto', timestamp: ago(15), clientEventId: `r-${Date.now()}-1`, snapshot: JPEG, matchDistance: 0.54, threshold: 0.55, livenessAttempts: 1 },
    { employeeCode: 'R2', eventType: 'auto', timestamp: ago(14), clientEventId: `r-${Date.now()}-2`, snapshot: JPEG },
  ] } });
  assert.deepEqual(bulk.body.results.map((r) => r.status), ['merged', 'skipped']);
  assert.equal(await db.punchSnapshot.count(), 2);
  assert.equal((await db.attendanceEvent.findFirst({ where: { reviewReasons: 'borderline' } })).reviewStatus, 'pending');

  // Refusals: every one is logged with its photo, but only one alert goes out
  const before = await db.auditLog.count({ where: { action: 'LIVENESS_FAILED' } });
  for (let i = 0; i < 2; i++) {
    const r = await call('/attendance/liveness-failed', { token: kiosk, body: { employeeCode: 'R1', reason: 'extra_blink', snapshot: JPEG } });
    assert.deepEqual(r, { status: 200, body: { ok: true } });
  }
  await sleep(500);
  assert.equal(await db.auditLog.count({ where: { action: 'LIVENESS_FAILED' } }), before + 2);
  assert.equal(await db.punchSnapshot.count({ where: { kind: 'refused', workerId: w1.id, eventId: null } }), 2);
  assert.equal(alerts.length, 1);
  assert.equal((await call('/attendance/liveness-failed', { token: kiosk, body: { employeeCode: 'NOPE', reason: 'timeout' } })).status, 404);
  assert.equal((await call('/attendance/liveness-failed', { token: kiosk, body: {} })).status, 400);

  console.log('punch review e2e passed');
} finally {
  server.kill();
  hook.close();
  await db.$disconnect();
}
