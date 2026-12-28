/**
 * End to end: adding a missed check-out from the review card. Wipes attendance data, so use a throwaway database.
 * Run: cd backend && npm run build && DATABASE_URL=... JWT_SECRET=... node scripts/e2e-missed-checkout.mjs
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

await db.manualCorrection.deleteMany();
await db.punchSnapshot.deleteMany();
await db.attendanceEvent.deleteMany();
await db.worker.deleteMany({ where: { employeeCode: { startsWith: 'MC' } } });
await db.systemSetting.deleteMany({ where: { key: 'perm_supervisor_correction_approve' } });

const user = async (username, role) => {
  const u = await db.user.upsert({
    where: { username },
    update: { role },
    create: { username, name: username, role },
  });
  return jwt.sign({ id: u.id, username, role }, process.env.JWT_SECRET, { expiresIn: '1h' });
};
const admin = await user('mc-admin', 'admin');
const supervisor = await user('mc-supervisor', 'supervisor');

// Three days ago at 20:00 IST, long past the check-out deadline
const day = new Date(Date.now() - 3 * 86400000 + 330 * 60000).toISOString().slice(0, 10);
const at = (time, plusDays = 0) => new Date(new Date(`${day}T${time}:00+05:30`).getTime() + plusDays * 86400000);
const forgotten = async (code, extra = []) => {
  const w = await db.worker.create({ data: { employeeCode: code, name: code, department: 'x' } });
  const e = await db.attendanceEvent.create({
    data: {
      workerId: w.id, eventType: 'checked-in', method: 'face', timestamp: at('20:00'), occurredAt: at('20:00'),
      receivedAt: at('20:00'), workDate: day, shiftStart: '20:00', shiftEnd: '05:00', syncStatus: 'accepted',
      reviewStatus: 'pending', reviewReasons: [...extra, 'no_checkout'].join(','),
    },
  });
  return { w, e };
};
const one = await forgotten('MC1');
const two = await forgotten('MC2', ['borderline']);
const three = await forgotten('MC3');

const server = spawn('node', ['dist/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
try {
  for (let i = 0; ; i++) {
    if (await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)) break;
    assert.ok(i < 100, 'server did not start');
    await sleep(100);
  }
  const call = async (path, token, body, method) => {
    const r = await fetch(U + path, {
      method: method ?? (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const card = async (id, token = admin) => {
    const q = (await call('/review', token)).body;
    return { ...q.pending.find((p) => p.eventId === id), canApply: q.canApply };
  };
  const add = (x, time, token, applyNow) =>
    call('/corrections', token, {
      employeeCode: x.w.employeeCode, eventType: 'checked-out', reason: 'Forgot to check out',
      correctedTime: time.toISOString(), closesEventId: x.e.id, applyNow,
    });
  const accept = (id) => call(`/review/${id}/accept`, admin, undefined, 'POST');
  const checkouts = (x) => db.attendanceEvent.count({ where: { workerId: x.w.id, eventType: 'checked-out' } });

  let c = await card(one.e.id);
  assert.equal(c.missingCheckout, true);
  assert.equal(c.checkoutPending, false);
  assert.equal(c.shiftEndsAt, at('05:00', 1).toISOString());
  assert.equal(c.canApply, true);
  assert.equal((await card(one.e.id, supervisor)).canApply, false);

  // Accept cannot clear a card whose check-out is still missing
  assert.equal((await accept(one.e.id)).status, 409);
  assert.equal((await db.attendanceEvent.findUnique({ where: { id: one.e.id } })).reviewStatus, 'pending');

  // With another reason, Accept clears that one and the card stays
  assert.equal((await accept(two.e.id)).status, 200);
  const kept = await db.attendanceEvent.findUnique({ where: { id: two.e.id } });
  assert.equal(kept.reviewStatus, 'pending');
  assert.equal(kept.reviewReasons, 'no_checkout');

  // Refused times write nothing
  for (const time of [at('19:00'), at('18:00', 1), new Date(Date.now() + 3600000)]) {
    const r = await add(one, time, admin, true);
    assert.equal(r.status, 400, JSON.stringify(r.body));
  }
  assert.equal(await db.manualCorrection.count(), 0);

  // A supervisor without approval rights cannot apply it, but can send it for approval
  assert.equal((await add(three, at('05:00', 1), supervisor, true)).status, 403);
  assert.equal(await db.manualCorrection.count(), 0);
  assert.equal((await add(three, at('05:00', 1), supervisor, false)).status, 201);
  assert.equal((await card(three.e.id)).checkoutPending, true);
  assert.equal(await checkouts(three), 0);
  assert.equal((await add(three, at('05:00', 1), admin, true)).status, 409);

  // The night shift belongs to the previous work date, even after midnight.
  const closed = await db.payrollExport.create({ data: {
    period: day + '_to_' + day, status: 'finalized', finalizedAt: new Date(), format: 'CSV', workerCount: 3,
  } });
  const pending = await db.manualCorrection.findFirstOrThrow({ where: { workerId: three.w.id } });
  const approval = await call('/corrections/' + pending.id + '/approve', admin, undefined, 'PATCH');
  assert.equal(approval.status, 409);
  assert.equal(approval.body.code, 'PAYROLL_FINALIZED');
  assert.equal(await checkouts(three), 0);
  assert.equal((await db.manualCorrection.findUniqueOrThrow({ where: { id: pending.id } })).status, 'pending');
  assert.equal((await add(one, at('05:00', 1), admin, true)).status, 409);
  assert.equal(await db.manualCorrection.count({ where: { workerId: one.w.id } }), 0);
  const closedCard = await card(three.e.id);
  assert.equal(closedCard.monthClosed, true);
  assert.equal(closedCard.missingCheckout, true);
  assert.equal((await accept(three.e.id)).status, 200);
  assert.equal((await db.attendanceEvent.findUniqueOrThrow({ where: { id: three.e.id } })).reviewStatus, 'accepted');
  await db.payrollExport.update({ where: { id: closed.id }, data: { status: 'void' } });

  // An admin saves and applies in one step, once
  const saved = await add(one, at('05:00', 1), admin, true);
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.status, 'approved');
  assert.equal(saved.body.reason, 'Forgot to check out');
  assert.equal(await checkouts(one), 1);
  const out = await db.attendanceEvent.findUnique({ where: { id: saved.body.appliedEventId } });
  assert.equal(out.workDate, day);
  assert.equal((await card(one.e.id)).eventId, undefined, 'card is gone');
  assert.equal((await add(one, at('05:00', 1), admin, true)).status, 409);
  assert.equal(await checkouts(one), 1);

  // Two saves at the same moment add one check-out
  const both = await Promise.all([add(two, at('05:00', 1), admin, true), add(two, at('05:00', 1), admin, true)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  assert.equal(await checkouts(two), 1);

  // The audit log says who added it
  const log = await db.auditLog.findFirst({ where: { actor: 'mc-admin', action: 'Correction Approved' } });
  assert.ok(log);
  // An expired photo does not clear a card that still lacks its check-out
  const four = await forgotten('MC4');
  await db.punchSnapshot.create({
    data: { eventId: four.e.id, workerId: four.w.id, kind: 'punch', image: 'x', takenAt: new Date(Date.now() - 90 * 86400000) },
  });
  await require('../dist/modules/punches/jobs.js').enforceSnapshotRetention();
  assert.equal((await db.attendanceEvent.findUnique({ where: { id: four.e.id } })).reviewStatus, 'pending');
  assert.equal(await db.punchSnapshot.count({ where: { workerId: four.w.id } }), 0);
  console.log('missed check-out end to end checks passed');
} finally {
  server.kill();
  await db.$disconnect();
}
