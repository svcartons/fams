/**
 * Today screen for a night worker, against a real database: after midnight they are still on last
 * night's work day, with its Late and Left-early tags. Makes its own throwaway database through TEST_PG.
 * Run: cd backend && npm run build && node scripts/test-night-shift-live.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { asCompany, throwawayDatabase } from './lib/testDatabase.mjs';

const require = createRequire(import.meta.url);
const t = (s) => new Date(s.replace(' ', 'T') + ':00+05:30');

const database = await throwawayDatabase('night_shift');
// The app reads DATABASE_URL when its database module loads
process.env.DATABASE_URL = database.url;
const { PrismaClient } = require('@prisma/client');
const setup = new PrismaClient({ datasources: { db: { url: asCompany(database.superuserUrl) } } });
const { liveStatus } = require('../dist/modules/punches/service.js');
const prisma = require('../dist/db.js').default;

try {
  const shift = await setup.shift.create({ data: { name: 'Night', startTime: '20:00', endTime: '06:00', capacity: 10 } });
  const w = await setup.worker.create({ data: { employeeCode: 'N1', name: 'Night One', department: 'x', shiftId: shift.id } });
  const punch = (eventType, when) => setup.attendanceEvent.create({
    data: { workerId: w.id, eventType, method: 'face', timestamp: t(when), workDate: '2026-12-01', shiftStart: '20:00', shiftEnd: '06:00' },
  });
  const at = async (when) => (await liveStatus(t(when))).find((x) => x.id === 'N1');

  await punch('checked-in', '2026-12-01 20:25');
  for (const when of ['2026-12-01 23:00', '2026-12-02 02:00']) {
    const s = await at(when);
    assert.equal(s.status, 'checked-in', when);
    assert.equal(s.late, true, when);
    assert.equal(s.lateMinutes, 25, when);
    assert.equal(s.workDate, '2026-12-01', when);
  }

  await punch('checked-out', '2026-12-02 04:00');
  for (const when of ['2026-12-02 04:30', '2026-12-02 13:59']) {
    const s = await at(when);
    assert.equal(s.status, 'checked-out', when);
    assert.equal(s.leftEarly, true, when);
    assert.equal(s.earlyMinutes, 120, when);
    assert.equal(s.lastEvent, t('2026-12-02 04:00').toISOString(), when);
  }

  // From 14:00 the next night could begin: due again, with nothing yet
  const next = await at('2026-12-02 14:00');
  assert.equal(next.status, 'absent');
  assert.equal(next.late, false);
  assert.equal(next.workDate, '2026-12-02');

  console.log('night shift live checks passed');
} finally {
  await setup.$disconnect();
  await prisma.$disconnect();
  await database.drop();
}
