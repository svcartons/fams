/**
 * End to end: times come out in Indian time on a server set to UTC. Wipes attendance data, so use a throwaway database.
 * Run: cd backend && npm run build && DATABASE_URL=... JWT_SECRET=... node scripts/e2e-india-time.mjs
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
const PORT = 3013;
const U = `http://127.0.0.1:${PORT}/api`;

await db.manualCorrection.deleteMany();
await db.punchSnapshot.deleteMany();
await db.attendanceEvent.deleteMany();
await db.worker.deleteMany({ where: { employeeCode: { startsWith: 'IT' } } });

const u = await db.user.upsert({
  where: { username: 'it-admin' },
  update: { role: 'admin' },
  create: { username: 'it-admin', name: 'it-admin', role: 'admin' },
});
const token = jwt.sign({ id: u.id, username: u.username, role: 'admin' }, process.env.JWT_SECRET, { expiresIn: '1h' });

const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const at = new Date(`${today}T09:00:00+05:30`);
const w = await db.worker.create({ data: { employeeCode: 'IT1', name: 'IT1', department: 'x' } });
await db.attendanceEvent.create({
  data: { workerId: w.id, eventType: 'checked-in', method: 'face', timestamp: at, occurredAt: at, receivedAt: at, workDate: today },
});

const server = spawn('node', ['dist/index.js'], { env: { ...process.env, TZ: 'UTC', PORT: String(PORT) }, stdio: 'ignore' });
try {
  for (let i = 0; ; i++) {
    if (await fetch(`${U}/health`).then((r) => r.ok).catch(() => false)) break;
    assert.ok(i < 100, 'server did not start');
    await sleep(100);
  }
  const get = async (path) => (await fetch(U + path, { headers: { Authorization: `Bearer ${token}` } })).json();

  const report = await get(`/report/daily?date=${today}`);
  assert.equal(report.records.find((r) => r.employeeCode === 'IT1').checkIn, '09:00');
  assert.equal((await get('/dashboard')).recentActivity[0].time, '09:00 AM');
  for (const [range, count] of [['day', 7], ['month', 12], ['year', 5]]) {
    const trend = await get(`/dashboard/trend?range=${range}`);
    assert.equal(trend.length, count, range);
  }
  assert.equal((await get('/dashboard/trend?range=day'))[6].present, 1);
  console.log('India time end to end checks passed');
} finally {
  server.kill();
  await db.$disconnect();
}
