/**
 * Regression: what a punch means from the worker's recent punches.
 * Run: cd backend && npm run build && node scripts/test-punch-rules.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { decidePunch, openShift, currentStatus, forgottenShifts, shiftEndAt, placeCorrection } = require('../dist/modules/punches/punchRules.js');

/** Indian time. */
const t = (s) => new Date(s.replace(' ', 'T') + ':00+05:30');
const ev = (eventType, when, workDate = when.slice(0, 10)) => ({ eventType, timestamp: t(when), workDate });
const day = { startTime: '09:00', endTime: '18:00' };
const night = { startTime: '20:00', endTime: '06:00' };
const run = (events, when, requested = 'auto', shift = day) =>
  decidePunch({ requested, events, at: t(when), workDate: when.slice(0, 10), shift });
const ok = (eventType, workDate, flags = [], lunch = null) => ({ ok: true, eventType, workDate, flags, lunch });

const in9 = ev('checked-in', '2026-12-03 09:00');
const out6 = ev('checked-out', '2026-12-03 18:00');
const lunch1 = ev('lunch-break', '2026-12-03 13:00');
const back = ev('checked-in', '2026-12-03 13:40');

assert.deepEqual(run([], '2026-12-03 09:00'), ok('checked-in', '2026-12-03'));
assert.deepEqual(run([in9], '2026-12-03 18:00'), ok('checked-out', '2026-12-03'));
// Day worker leaving after midnight closes the day the shift started
assert.deepEqual(run([ev('checked-in', '2026-12-03 12:00')], '2026-12-04 00:00'), ok('checked-out', '2026-12-03'));
// Exactly 16 hours is still a check-out (flagged long); a minute more is a new shift
assert.deepEqual(run([in9], '2026-12-04 01:00'), ok('checked-out', '2026-12-03', ['long_shift']));
assert.deepEqual(run([in9], '2026-12-04 01:01'), ok('checked-in', '2026-12-04'));
// Forgot to check out, back early next morning
assert.deepEqual(run([ev('checked-in', '2026-12-03 18:00')], '2026-12-04 08:30'), ok('checked-out', '2026-12-03', ['long_shift']));
assert.deepEqual(run([in9], '2026-12-03 23:00'), ok('checked-out', '2026-12-03'));
// Lunch
assert.deepEqual(run([in9], '2026-12-03 13:00', 'lunch-break'), ok('lunch-break', '2026-12-03', [], 'started'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 13:40'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 13:40', 'lunch-break'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 15:01'), ok('checked-in', '2026-12-03', ['long_lunch'], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 15:00'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1, back], '2026-12-03 16:00', 'lunch-break'), ok('lunch-break', '2026-12-03', ['second_lunch'], 'started'));
assert.deepEqual(run([in9, lunch1, back], '2026-12-03 18:00'), ok('checked-out', '2026-12-03'));
assert.deepEqual(run([], '2026-12-03 13:00', 'lunch-break'), { ok: false, error: 'Check in before starting lunch' });
// Tea break (entered by hand or another client) is resumed by the next scan
assert.deepEqual(run([in9, ev('tea-break', '2026-12-03 11:00')], '2026-12-03 11:10'), ok('checked-in', '2026-12-03'));
assert.deepEqual(run([in9, ev('tea-break', '2026-12-03 11:00')], '2026-12-03 11:10', 'tea-break'), { ok: false, error: 'Worker is already tea-break' });
// Repeats
assert.deepEqual(run([in9], '2026-12-03 10:00', 'checked-in'), { ok: false, error: 'Worker is already checked-in' });
assert.deepEqual(run([in9, out6], '2026-12-03 19:00', 'checked-out'), { ok: false, error: 'Worker is already checked-out' });
// Night worker steps out after midnight
const n = [ev('checked-in', '2026-12-03 20:00'), ev('checked-out', '2026-12-04 01:00', '2026-12-03')];
assert.deepEqual(run(n, '2026-12-04 01:30', 'auto', night), ok('checked-in', '2026-12-03'));
assert.deepEqual(run(n, '2026-12-04 03:01', 'auto', night), ok('checked-in', '2026-12-04'));
assert.deepEqual(run(n, '2026-12-04 01:30', 'auto', day), ok('checked-in', '2026-12-04'));
// A second check-in after lunch does not restart the shift clock
assert.equal(openShift([in9, lunch1, back], t('2026-12-03 17:00')).startedAt.getTime(), in9.timestamp.getTime());
assert.equal(openShift([in9, out6], t('2026-12-03 19:00')), null);

// Live status follows a shift that is still open
const nightIn = ev('checked-in', '2026-12-03 20:00');
assert.equal(currentStatus([nightIn], t('2026-12-04 02:00'), '2026-12-04'), 'checked-in');
assert.equal(currentStatus([nightIn], t('2026-12-04 13:00'), '2026-12-04'), 'absent');
assert.equal(currentStatus([in9, lunch1], t('2026-12-03 13:10'), '2026-12-03'), 'lunch-break');
assert.equal(currentStatus([in9, ev('tea-break', '2026-12-03 11:00')], t('2026-12-03 11:05'), '2026-12-03'), 'tea-break');
assert.equal(currentStatus([in9, out6], t('2026-12-03 19:00'), '2026-12-03'), 'checked-out');

// Shifts never checked out
assert.deepEqual(forgottenShifts([in9], t('2026-12-04 01:00')), []);
assert.deepEqual(forgottenShifts([in9], t('2026-12-04 01:01')), [in9]);
assert.deepEqual(forgottenShifts([in9, lunch1], t('2026-12-05 00:00')), [in9]);
const next = ev('checked-in', '2026-12-04 09:00');
assert.deepEqual(forgottenShifts([in9, next], t('2026-12-04 10:00')), [in9]);
assert.deepEqual(forgottenShifts([in9, out6], t('2026-12-05 00:00')), []);
assert.deepEqual(forgottenShifts([in9, lunch1, back], t('2026-12-03 17:00')), []);

assert.equal(shiftEndAt('2026-12-03', day).toISOString(), t('2026-12-03 18:00').toISOString());
assert.equal(shiftEndAt('2026-12-03', night).toISOString(), t('2026-12-04 06:00').toISOString());

// Manual corrections keep the punches in order
const add = (eventType, when) => ({ eventType, timestamp: t(when) });
assert.deepEqual(placeCorrection([in9], add('checked-out', '2026-12-04 00:30'), '2026-12-04'), { ok: true, workDate: '2026-12-03' });
assert.equal(placeCorrection([in9], add('checked-in', '2026-12-03 11:00'), '2026-12-03').error, 'Worker is already checked in at that time');
assert.equal(placeCorrection([in9], add('checked-in', '2026-12-03 08:00'), '2026-12-03').error, 'There is already a check-in right after that time');
assert.equal(placeCorrection([], add('checked-out', '2026-12-03 18:00'), '2026-12-03').error, 'There is no check-in before that time');
assert.equal(placeCorrection([in9, out6], add('checked-out', '2026-12-03 13:00'), '2026-12-03').error, 'There is already a check-out right after that time');
assert.deepEqual(placeCorrection([in9, out6], add('lunch-break', '2026-12-03 13:00'), '2026-12-03'), { ok: true, workDate: '2026-12-03' });
assert.equal(placeCorrection([in9, lunch1, out6], add('checked-in', '2026-12-03 14:00'), '2026-12-03').ok, true);
assert.equal(placeCorrection([], add('lunch-break', '2026-12-03 13:00'), '2026-12-03').error, 'There is no check-in before that time');
assert.equal(placeCorrection([], add('checked-in', '2026-12-03 09:00'), '2026-12-03').ok, true);

console.log('punch rule checks passed');
