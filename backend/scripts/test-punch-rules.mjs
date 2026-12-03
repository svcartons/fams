/**
 * Regression: automatic punch resolution.
 * Run: cd backend && npm run build && node scripts/test-punch-rules.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { resolveAutoPunch } = require('../dist/modules/punches/punchRules.js');

const HOUR = 3_600_000;
const at = new Date('2026-08-08T00:30:00Z'); // 06:00 IST on the 8th
const night = { startTime: '22:00', endTime: '06:00' };
const day = { startTime: '06:00', endTime: '14:00' };
const checkIn = (ageMs, eventType = 'checked-in', workDate = '2026-08-07') => ({
  eventType,
  workDate,
  timestamp: new Date(at.getTime() - ageMs),
});
const run = (over) =>
  resolveAutoPunch({ latestOnDay: null, previous: checkIn(8 * HOUR), at, workDate: '2026-08-08', shift: night, ...over });

const closesNight = { eventType: 'checked-out', workDate: '2026-08-07' };
const startsToday = { eventType: 'checked-in', workDate: '2026-08-08' };

assert.deepEqual(run(), closesNight);
assert.deepEqual(run({ previous: checkIn(16 * HOUR - 60_000) }), closesNight);
assert.deepEqual(run({ previous: checkIn(16 * HOUR) }), startsToday);
assert.deepEqual(run({ shift: null }), startsToday);
assert.deepEqual(run({ shift: day }), startsToday);
assert.deepEqual(run({ previous: null }), startsToday);
assert.deepEqual(run({ previous: checkIn(8 * HOUR, 'checked-out') }), startsToday);
assert.deepEqual(run({ previous: checkIn(8 * HOUR, 'checked-in', '2026-08-06') }), startsToday);
// An event already on this work day decides the punch as before
assert.deepEqual(run({ latestOnDay: checkIn(HOUR, 'checked-in', '2026-08-08') }), { eventType: 'checked-out', workDate: '2026-08-08' });

console.log('punch rule checks passed');
