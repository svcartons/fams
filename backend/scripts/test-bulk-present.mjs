/**
 * Marking many workers present: what a full shift is, and which requests are refused.
 * Run: cd backend && npm run build && node scripts/test-bulk-present.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { fullShiftHours, readBulkPresent } = require('../dist/utils/bulkPresent.js');

// A full shift is the worker's shift length, all normal time
assert.deepEqual(fullShiftHours({ startTime: '09:00', endTime: '17:00' }), { hours: 8, regularHours: 8, overtimeHours: 0 });
assert.deepEqual(fullShiftHours({ startTime: '20:00', endTime: '06:00' }), { hours: 10, regularHours: 10, overtimeHours: 0 });
assert.deepEqual(fullShiftHours(null), { hours: 8, regularHours: 8, overtimeHours: 0 }); // no shift: 9 to 5

const today = '2026-12-18';
const ok = (body) => readBulkPresent(body, today);
assert.deepEqual(ok({ date: '2026-12-17', employeeCodes: ['W-1', 'W-2', 'W-1'], reason: ' Power cut ' }),
  { ok: true, date: '2026-12-17', employeeCodes: ['W-1', 'W-2'], reason: 'Power cut' });
assert.equal(ok({ date: today, employeeCodes: ['W-1'], reason: 'Camera down' }).ok, true);

const refused = (body) => { const r = ok(body); assert.equal(r.ok, false); return r.error; };
assert.match(refused({ date: '2026-12-19', employeeCodes: ['W-1'], reason: 'x' }), /future/);
assert.match(refused({ date: '2026-02-30', employeeCodes: ['W-1'], reason: 'x' }), /date/);
assert.match(refused({ date: '17-12-2026', employeeCodes: ['W-1'], reason: 'x' }), /date/);
assert.match(refused({ date: '2026-12-17', employeeCodes: [], reason: 'x' }), /worker/);
assert.match(refused({ date: '2026-12-17', employeeCodes: 'W-1', reason: 'x' }), /worker/);
assert.match(refused({ date: '2026-12-17', employeeCodes: [''], reason: 'x' }), /worker/);
assert.match(refused({ date: '2026-12-17', employeeCodes: Array.from({ length: 501 }, (_, i) => `W-${i}`), reason: 'x' }), /500/);
assert.match(refused({ date: '2026-12-17', employeeCodes: ['W-1'], reason: '   ' }), /reason/);
assert.match(refused({ date: '2026-12-17', employeeCodes: ['W-1'] }), /reason/);
assert.match(refused({ date: '2026-12-17', employeeCodes: ['W-1'], reason: 'x'.repeat(201) }), /reason/);
assert.match(refused(undefined), /date/);

console.log('bulk present checks passed');
