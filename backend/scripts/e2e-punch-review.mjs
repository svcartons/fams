/**
 * End to end: punch photos, flags, refused punches. Wipes attendance data, so use a throwaway database.
 * Run: cd backend && npm run build && DATABASE_URL=... node scripts/e2e-punch-review.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { asCompany } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
// The test's own setup and checks act as company 1; the server sets the company itself
const db = new PrismaClient({ datasources: { db: { url: asCompany(process.env.DATABASE_URL) } } });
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
  await db.systemSetting.upsert({ where: { companyId_key: { companyId: 1, key } }, update: { value }, create: { key, value } });
}
await db.punchSnapshot.deleteMany();
for (const role of ['admin', 'hr', 'supervisor']) {
  await db.user.upsert({ where: { id: `e2e-${role}` }, update: {}, create: { id: `e2e-${role}`, username: `e2e-${role}`, name: role, role } });
}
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

  /** The photo is saved just after the reply. */
  const photoOf = async (r) => {
    for (let i = 0; !(await db.punchSnapshot.findUnique({ where: { eventId: r.body.id } })); i++) {
      assert.ok(i < 50, 'photo not saved');
      await sleep(100);
    }
  };

  // A punch that passed on the second try keeps an encrypted photo and waits for review
  const original = { clientEventId: 'review-1', occurredAt: ago(30) };
  const first = await punch({ ...original, snapshot: JPEG, livenessAttempts: 2, matchDistance: 0.3, threshold: 0.55, livenessEnabled: true });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  await photoOf(first);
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

  // Review: supervisors only
  const jwt = require('jsonwebtoken');
  for (const role of ['supervisor', 'hr', 'admin']) {
    const username = 'e2e-' + role;
    await db.user.upsert({ where: { username }, update: {}, create: { id: username, name: username, username, role } });
  }
  const staff = (role) => jwt.sign({ id: `e2e-${role}`, username: `e2e-${role}`, role }, process.env.JWT_SECRET, { expiresIn: '5m' });
  const sup = staff('supervisor');
  assert.equal((await call('/review', { token: kiosk })).status, 403);
  assert.equal((await call('/review', { token: staff('hr') })).status, 403);
  assert.equal((await call('/review')).status, 401);

  const queue = (await call('/review', { token: sup })).body;
  assert.equal(queue.pending.length, 2);
  assert.equal(queue.refused.length, 2);
  assert.equal(queue.refused[0].workerName, 'Review One');
  const retried = queue.pending.find((p) => p.eventId === first.body.id);
  const borderline = queue.pending.find((p) => p.eventId !== first.body.id);
  assert.deepEqual(retried.reasons, ['retried']);
  assert.equal(retried.employeeCode, 'R1');
  assert.deepEqual((await call('/review/count', { token: sup })).body, { pending: 2 });
  assert.equal((await call(`/review/snapshot/${retried.snapshotId}`, { token: sup })).body.image, JPEG);
  assert.equal((await call('/review/snapshot/nope', { token: sup })).status, 404);
  await db.worker.update({ where: { id: w1.id }, data: { avatarPhoto: 'data:image/jpeg;base64,face' } });
  assert.deepEqual((await call(`/review/reference/${w1.id}`, { token: sup })).body, { image: 'data:image/jpeg;base64,face' });
  assert.deepEqual((await call(`/review/reference/${borderline.workerId}`, { token: sup })).body, { image: null });

  const closed = await db.payrollExport.create({ data: {
    period: first.body.workDate.slice(0, 7), finalizedAt: new Date(), status: 'finalized', workerCount: 1, format: 'CSV',
  } });
  const locked = await call('/review/' + retried.eventId + '/reject', { token: sup, body: { reason: 'Wrong worker' } });
  assert.equal(locked.status, 409);
  assert.equal(locked.body.code, 'PAYROLL_FINALIZED');
  const late = await db.attendanceEvent.create({ data: {
    workerId: w1.id, eventType: 'checked-in', method: 'face', timestamp: new Date(first.body.timestamp),
    occurredAt: new Date(first.body.timestamp), receivedAt: new Date(Date.now() + 1000),
    workDate: first.body.workDate, reviewStatus: 'pending', reviewReasons: 'month_closed',
  } });
  const lateCard = (await call('/review', { token: sup })).body.pending.find((p) => p.eventId === late.id);
  assert.equal(lateCard.monthClosed, true);
  assert.deepEqual(lateCard.reasons, ['month_closed']);
  assert.equal((await call(`/review/${late.id}/reject`, { token: sup, body: { reason: 'Wrong person' } })).status, 200);
  assert.equal(await db.attendanceEvent.findUnique({ where: { id: late.id } }), null);
  assert.ok(await db.punchHistory.findFirst({ where: { eventId: late.id, operation: 'DELETE' } }));
  assert.equal((await db.payrollExport.findUniqueOrThrow({ where: { id: closed.id } })).status, 'finalized');
  await db.payrollExport.update({ where: { id: closed.id }, data: { status: 'void' } });

  // Reject needs a reason, deletes the punch and keeps the photo
  assert.equal((await call(`/review/${retried.eventId}/reject`, { token: sup, body: { reason: '  ' } })).status, 400);
  assert.equal((await call(`/review/${retried.eventId}/reject`, { token: sup, body: { reason: 'Photo of a phone' } })).status, 200);
  assert.equal(await db.attendanceEvent.findUnique({ where: { id: retried.eventId } }), null);
  const kept = await db.punchSnapshot.findUnique({ where: { id: retried.snapshotId } });
  assert.equal(kept.kind, 'rejected');
  assert.equal(kept.eventId, null);
  assert.equal(await db.auditLog.count({ where: { action: 'REVIEW_REJECT', target: 'R1', details: { contains: 'Photo of a phone' } } }) > 0, true);
  assert.equal((await call(`/review/${retried.eventId}/accept`, { token: sup, method: 'POST' })).status, 404);

  const audit = await db.auditLog.findFirstOrThrow({ where: { action: 'REVIEW_REJECT', target: 'R1', details: { contains: retried.eventId } } });
  assert.equal(JSON.parse(audit.details).eventId, retried.eventId);
  assert.equal(JSON.parse(audit.details).workDate, first.body.workDate);
  assert.ok(audit.hash);

  assert.equal((await punch(original)).status, 400);
  const replay = await call('/attendance/bulk-sync', { token: kiosk, body: { events: [{
    employeeCode: 'R1', clientEventId: original.clientEventId, timestamp: original.occurredAt, eventType: 'auto',
  }] } });
  assert.equal(replay.body.results[0].status, 'rejected');
  assert.equal(await db.attendanceEvent.count({ where: { clientEventId: original.clientEventId } }), 0);
  const history = await db.punchHistory.findMany({ where: { eventId: first.body.id }, orderBy: { recordedAt: 'asc' } });
  assert.equal(history[0].operation, 'INSERT');
  assert.equal(history.at(-1).operation, 'DELETE');
  assert.equal(history[0].data.workerId, w1.id);
  await assert.rejects(db.punchHistory.deleteMany({ where: { eventId: first.body.id } }), /append-only/);

  // Accept clears the flag; a punch that is not waiting cannot be rejected
  assert.equal((await call(`/review/${borderline.eventId}/accept`, { token: sup, method: 'POST' })).status, 200);
  assert.equal((await db.attendanceEvent.findUnique({ where: { id: borderline.eventId } })).reviewStatus, 'accepted');
  assert.equal((await call(`/review/${borderline.eventId}/reject`, { token: sup, body: { reason: 'late' } })).status, 409);
  assert.equal((await call(`/review/${noPhoto.body.id}/reject`, { token: sup, body: { reason: 'x' } })).status, 409);

  // Rejecting with an expired photo still works
  const expired = await punch({ occurredAt: ago(10), snapshot: JPEG, livenessAttempts: 3 });
  await photoOf(expired);
  await db.punchSnapshot.deleteMany({ where: { eventId: expired.body.id } });
  assert.equal((await call(`/review/${expired.body.id}/reject`, { token: sup, body: { reason: 'no photo' } })).status, 200);

  // Retention: old photos go, and an unreviewed punch is accepted with an audit note
  const old = await punch({ occurredAt: ago(5), snapshot: JPEG, livenessAttempts: 2 });
  assert.equal(old.status, 201, JSON.stringify(old.body));
  await photoOf(old);
  await db.punchSnapshot.update({ where: { eventId: old.body.id }, data: { takenAt: new Date(Date.now() - 61 * 86400000) } });
  const total = await db.punchSnapshot.count();
  const { enforceSnapshotRetention } = require('../dist/modules/punches/jobs.js');
  await enforceSnapshotRetention();
  assert.equal(await db.punchSnapshot.count(), total - 1);
  assert.equal((await db.attendanceEvent.findUnique({ where: { id: old.body.id } })).reviewStatus, 'accepted');
  assert.ok(await db.auditLog.findFirst({ where: { details: { contains: 'accepted: photo expired unreviewed' } } }));

  // Removing a worker, or a factory reset, removes their punch photos
  const admin = staff('admin');
  const r2 = await db.worker.findFirst({ where: { employeeCode: 'R2' } });
  assert.ok((await db.punchSnapshot.count({ where: { workerId: r2.id } })) > 0);
  assert.equal((await call('/workers/R2', { token: admin, method: 'DELETE' })).status, 200);
  assert.equal(await db.punchSnapshot.count({ where: { workerId: r2.id } }), 0);
  assert.ok((await db.punchSnapshot.count()) > 0);
  assert.equal((await call('/settings/factory-reset', { token: admin, method: 'POST' })).status, 200);
  assert.equal(await db.punchSnapshot.count(), 0);

  console.log('punch review e2e passed');
} finally {
  server.kill();
  hook.close();
  await db.$disconnect();
}
