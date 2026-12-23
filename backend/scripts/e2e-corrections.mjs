/**
 * End to end: corrections, with the database far away as it is on the live server. Each trip to it
 * takes 150 ms here. Then the missed check-out checks, at full speed. Uses its own throwaway databases.
 * Run: cd backend && npm run test:corrections
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
const JWT_SECRET = 'corrections-test-secret-corrections-test';
const PORT = 3013;
const U = `http://127.0.0.1:${PORT}/api`;

let delay = 0;
/** Passes everything on to the database, late. */
async function farAway(url) {
  const to = new URL(url);
  const { hostname, port } = to;
  const late = (a, b) => a.on('data', (d) => setTimeout(() => b.writable && b.write(d), delay));
  const link = net.createServer((client) => {
    const server = net.connect(Number(port), hostname);
    late(client, server);
    late(server, client);
    for (const s of [client, server]) s.on('error', () => {}).on('close', () => { client.destroy(); server.destroy(); });
  });
  await new Promise((r) => link.listen(0, '127.0.0.1', r));
  to.hostname = '127.0.0.1';
  to.port = String(link.address().port);
  return { url: to.toString(), close: () => link.close() };
}

async function slowDatabase() {
  const made = await throwawayDatabase('corrections_slow');
  const link = await farAway(made.url);
  const db = new PrismaClient({ datasources: { db: { url: asCompany(made.url) } } });
  const env = { ...process.env, PORT: String(PORT), NODE_ENV: 'test', DATABASE_URL: link.url, JWT_SECRET, BIOMETRIC_ENCRYPTION_KEY: 'test-key' };
  delete env.MULTI_COMPANY;
  const server = spawn(process.execPath, ['dist/index.js'], { env, stdio: 'ignore' });
  try {
    for (let i = 0; !(await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)); i++) {
      assert.ok(i < 100, 'server did not start');
      await sleep(100);
    }
    const boss = await db.user.create({ data: { username: 'boss', name: 'Boss', role: 'admin' } });
    const token = jwt.sign({ id: boss.id, username: 'boss', role: 'admin' }, JWT_SECRET, { expiresIn: '1h' });
    const day = new Date(Date.now() - 3 * 86400000 + 330 * 60000).toISOString().slice(0, 10);
    const checkIn = new Date(`${day}T09:00:00+05:30`);
    const forgotten = async (code) => {
      const w = await db.worker.create({ data: { employeeCode: code, name: code, department: 'x' } });
      const e = await db.attendanceEvent.create({
        data: {
          workerId: w.id, eventType: 'checked-in', method: 'face', timestamp: checkIn, occurredAt: checkIn, receivedAt: checkIn,
          workDate: day, shiftStart: '09:00', shiftEnd: '18:00', syncStatus: 'accepted', reviewStatus: 'pending', reviewReasons: 'no_checkout',
        },
      });
      return { w, e };
    };
    const add = async (x) => {
      const started = Date.now();
      const r = await fetch(`${U}/corrections`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          employeeCode: x.w.employeeCode, eventType: 'checked-out', reason: 'Forgot to check out',
          correctedTime: `${day}T12:30:00.000Z`, closesEventId: x.e.id, applyNow: true,
        }),
      });
      return { status: r.status, body: await r.json(), ms: Date.now() - started };
    };
    const saved = async (x) => ({
      corrections: await db.manualCorrection.count({ where: { workerId: x.w.id } }),
      checkouts: await db.attendanceEvent.count({ where: { workerId: x.w.id, eventType: 'checked-out' } }),
    });

    const far = await forgotten('FAR');
    delay = 75;
    const r = await add(far);
    const again = await add(await forgotten('FAR2'));
    delay = 0;
    console.log(`    first ${r.status} after ${r.ms} ms, next ${again.status} after ${again.ms} ms`, await saved(far));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(again.status, 201, JSON.stringify(again.body));
    assert.deepEqual(await saved(far), { corrections: 1, checkouts: 1 });
    assert.equal((await db.attendanceEvent.findUnique({ where: { id: far.e.id } })).reviewStatus, 'accepted', 'the card is cleared');
    console.log('ok  a missed check-out is saved with the database far away');

    // The last step fails: "failed" must mean nothing was saved
    await db.$executeRawUnsafe(`CREATE FUNCTION refuse() RETURNS trigger AS $$ BEGIN
      IF NEW.action = 'Correction Approved' THEN RAISE EXCEPTION 'test'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe('CREATE TRIGGER refuse BEFORE INSERT ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION refuse()');
    const broken = await forgotten('BROKEN');
    assert.equal((await add(broken)).status, 500);
    assert.deepEqual(await saved(broken), { corrections: 0, checkouts: 0 });
    console.log('ok  a correction that fails saves nothing');
  } finally {
    server.kill();
    link.close();
    await db.$disconnect();
    await made.drop();
  }
}

async function missedCheckouts() {
  const made = await throwawayDatabase('corrections_missed');
  try {
    const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: made.url, JWT_SECRET, BIOMETRIC_ENCRYPTION_KEY: 'test-key' };
    delete env.MULTI_COMPANY;
    const code = await new Promise((r) => spawn(process.execPath, ['scripts/e2e-missed-checkout.mjs'], { env, stdio: 'inherit' }).on('close', r));
    assert.equal(code, 0, 'missed check-out checks');
  } finally {
    await made.drop();
  }
}

// One after the other: making a database holds up this process, and with it the slow link
await slowDatabase();
await missedCheckouts();
