/**
 * Regression: what a punch means from the worker's recent punches and shift.
 * Run: cd backend && npm run build && node scripts/test-punch-rules.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { decidePunch, shiftForNewDay, openShift, currentStatus, forgottenShifts, placeCorrection } = require('../dist/modules/punches/punchRules.js');
const { DEFAULT_SHIFT, shiftTimes, shiftDateFor, shiftStartAt, shiftEndAt, checkoutDeadline } = require('../dist/utils/shiftTimes.js');

/** Indian time. */
const t = (s) => new Date(s.replace(' ', 'T') + ':00+05:30');
const day = { startTime: '09:00', endTime: '17:00' };
const night = { startTime: '20:00', endTime: '06:00' };
const ev = (eventType, when, workDate = when.slice(0, 10), shift = day) =>
  ({ eventType, timestamp: t(when), workDate, shiftStart: shift.startTime, shiftEnd: shift.endTime });
const run = (events, when, requested = 'auto', shift = day) => decidePunch({ requested, events, at: t(when), shift });
const ok = (eventType, workDate, flags = [], lunch = null, shift = day) =>
  ({ ok: true, eventType, workDate, shiftStart: shift.startTime, shiftEnd: shift.endTime, flags, lunch });

// Shift times and the cycle around them
assert.deepEqual(DEFAULT_SHIFT, day);
assert.deepEqual(shiftTimes(null), day);
assert.deepEqual(shiftTimes({ startTime: '9am', endTime: '' }), day);
assert.deepEqual(shiftTimes(night), night);
assert.equal(shiftStartAt('2026-12-03', day).getTime(), t('2026-12-03 09:00').getTime());
assert.equal(shiftEndAt('2026-12-03', day).getTime(), t('2026-12-03 17:00').getTime());
assert.equal(shiftEndAt('2026-12-03', night).getTime(), t('2026-12-04 06:00').getTime());
assert.equal(checkoutDeadline('2026-12-03', day).getTime(), t('2026-12-04 06:00').getTime());
assert.equal(checkoutDeadline('2026-12-03', night).getTime(), t('2026-12-04 17:00').getTime());
assert.equal(shiftDateFor(t('2026-12-04 03:00'), day), '2026-12-04'); // 6 hours early
assert.equal(shiftDateFor(t('2026-12-04 02:59'), day), '2026-12-03');
assert.equal(shiftDateFor(t('2026-12-04 01:00'), night), '2026-12-03'); // late for last evening
assert.equal(shiftDateFor(t('2026-12-03 14:00'), night), '2026-12-03');

const in9 = ev('checked-in', '2026-12-03 09:00');
const out5 = ev('checked-out', '2026-12-03 17:00');
const lunch1 = ev('lunch-break', '2026-12-03 13:00');
const back = ev('checked-in', '2026-12-03 13:40');

assert.deepEqual(run([], '2026-12-03 09:00'), ok('checked-in', '2026-12-03'));
assert.deepEqual(run([], '2026-12-04 04:00'), ok('checked-in', '2026-12-04'));
assert.deepEqual(run([in9], '2026-12-03 17:00'), ok('checked-out', '2026-12-03'));
assert.deepEqual(run([ev('checked-in', '2026-12-03 12:00')], '2026-12-03 20:00'), ok('checked-out', '2026-12-03'));
// Over 16 hours still checks out, up to 3 hours before the next shift
assert.deepEqual(run([in9], '2026-12-04 01:00'), ok('checked-out', '2026-12-03'));
assert.deepEqual(run([in9], '2026-12-04 02:00'), ok('checked-out', '2026-12-03', ['long_shift']));
assert.deepEqual(run([in9], '2026-12-04 06:00'), ok('checked-out', '2026-12-03', ['long_shift']));
assert.deepEqual(run([in9], '2026-12-04 06:01'), ok('checked-in', '2026-12-04'));
assert.deepEqual(run([in9], '2026-12-04 09:00'), ok('checked-in', '2026-12-04'));
// An unfinished shift that may still be checked out takes the scan first
assert.deepEqual(run([in9], '2026-12-04 04:00'), ok('checked-out', '2026-12-03', ['long_shift']));
// Night shift
const nightIn = ev('checked-in', '2026-12-03 20:00', '2026-12-03', night);
assert.deepEqual(run([], '2026-12-04 01:00', 'auto', night), ok('checked-in', '2026-12-03', [], null, night));
assert.deepEqual(run([nightIn], '2026-12-04 06:00', 'auto', night), ok('checked-out', '2026-12-03', [], null, night));
assert.deepEqual(run([nightIn], '2026-12-04 20:00', 'auto', night), ok('checked-in', '2026-12-04', [], null, night));
const nightOut = ev('checked-out', '2026-12-04 01:00', '2026-12-03', night);
assert.deepEqual(run([nightIn, nightOut], '2026-12-04 05:00', 'auto', night), ok('checked-in', '2026-12-03', [], null, night));
// A shift that was moved keeps the times the check-in was made under
assert.deepEqual(run([in9], '2026-12-03 17:00', 'auto', night), ok('checked-out', '2026-12-03'));
// Rows saved before shift times were recorded use the worker's current shift
const legacy = { eventType: 'checked-in', timestamp: t('2026-12-03 20:00'), workDate: '2026-12-03' };
assert.deepEqual(run([legacy], '2026-12-04 06:00', 'auto', night), ok('checked-out', '2026-12-03', [], null, night));
// Coming back after checking out is the same day
assert.deepEqual(run([in9, out5], '2026-12-03 18:00'), ok('checked-in', '2026-12-03'));

// Lunch
assert.deepEqual(run([in9], '2026-12-03 13:00', 'lunch-break'), ok('lunch-break', '2026-12-03', [], 'started'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 13:40'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 13:40', 'lunch-break'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 15:00'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 15:01'), ok('checked-in', '2026-12-03', ['long_lunch'], 'ended'));
assert.deepEqual(run([in9, lunch1, back], '2026-12-03 16:00', 'lunch-break'), ok('lunch-break', '2026-12-03', ['second_lunch'], 'started'));
assert.deepEqual(run([in9, lunch1, back], '2026-12-03 17:00'), ok('checked-out', '2026-12-03'));
assert.deepEqual(run([], '2026-12-03 13:00', 'lunch-break'), { ok: false, error: 'Check in before starting lunch' });
// Tea break (entered by hand or another client) is resumed by the next scan
assert.deepEqual(run([in9, ev('tea-break', '2026-12-03 11:00')], '2026-12-03 11:10'), ok('checked-in', '2026-12-03'));
assert.deepEqual(run([in9, ev('tea-break', '2026-12-03 11:00')], '2026-12-03 11:10', 'tea-break'), { ok: false, error: 'Worker is already tea-break' });
// Repeats
assert.deepEqual(run([in9], '2026-12-03 10:00', 'checked-in'), { ok: false, error: 'Worker is already checked-in' });
assert.deepEqual(run([in9, out5], '2026-12-03 19:00', 'checked-out'), { ok: false, error: 'Worker is already checked-out' });
// A second check-in after lunch does not restart the shift
assert.equal(openShift([in9, lunch1, back], t('2026-12-03 17:00'), day).startedAt.getTime(), in9.timestamp.getTime());
assert.equal(openShift([in9, out5], t('2026-12-03 19:00'), day), null);

/** Scans one after another, each decided against everything before it. */
const chain = (scans, shift = day) => {
  const events = [];
  for (const when of scans) {
    const d = run(events, when, 'auto', shift);
    assert.ok(d.ok, `${when}: ${d.error}`);
    events.push({ eventType: d.eventType, timestamp: t(when), workDate: d.workDate, shiftStart: d.shiftStart, shiftEnd: d.shiftEnd });
  }
  return events;
};
const read = (events) => events.map((e) => `${e.eventType.slice(8)} ${e.workDate.slice(8)}`);

// One stray evening scan never turns the following days upside down
const stray = chain([
  '2026-12-01 09:00', '2026-12-01 17:00', '2026-12-01 17:04',
  '2026-12-02 09:00', '2026-12-02 17:00',
  '2026-12-03 09:00', '2026-12-03 17:00',
]);
assert.deepEqual(read(stray), ['in 01', 'out 01', 'in 01', 'in 02', 'out 02', 'in 03', 'out 03']);
assert.deepEqual(forgottenShifts(stray, t('2026-12-03 18:00'), day), [stray[2]]);
// A forgotten check-out costs only that day
assert.deepEqual(read(chain(['2026-12-01 09:00', '2026-12-02 09:00', '2026-12-02 17:00'])), ['in 01', 'in 02', 'out 02']);
// A week of night shifts, one of them reached after midnight
assert.deepEqual(
  read(chain(['2026-12-01 20:00', '2026-12-02 06:10', '2026-12-03 01:00', '2026-12-03 06:00', '2026-12-03 20:00', '2026-12-04 06:00'], night)),
  ['in 01', 'out 01', 'in 02', 'out 02', 'in 03', 'out 03'],
);

// Live status follows a shift that is still open
assert.equal(currentStatus([nightIn], t('2026-12-04 02:00'), '2026-12-04', night), 'checked-in');
assert.equal(currentStatus([nightIn], t('2026-12-04 17:01'), '2026-12-04', night), 'absent');
assert.equal(currentStatus([in9, lunch1], t('2026-12-03 13:10'), '2026-12-03', day), 'lunch-break');
assert.equal(currentStatus([in9, ev('tea-break', '2026-12-03 11:00')], t('2026-12-03 11:05'), '2026-12-03', day), 'tea-break');
assert.equal(currentStatus([in9, out5], t('2026-12-03 19:00'), '2026-12-03', day), 'checked-out');

// Shifts never checked out
assert.deepEqual(forgottenShifts([in9], t('2026-12-04 06:00'), day), []);
assert.deepEqual(forgottenShifts([in9], t('2026-12-04 06:01'), day), [in9]);
assert.deepEqual(forgottenShifts([in9, lunch1], t('2026-12-05 00:00'), day), [in9]);
assert.deepEqual(forgottenShifts([in9, out5], t('2026-12-05 00:00'), day), []);
assert.deepEqual(forgottenShifts([in9, lunch1, back], t('2026-12-03 17:00'), day), []);
// A check-out entered too late to belong to the shift does not hide it
assert.deepEqual(forgottenShifts([in9, ev('checked-out', '2026-12-04 10:00', '2026-12-04')], t('2026-12-04 11:00'), day), [in9]);

// Manual corrections keep the punches in order
const add = (eventType, when) => ({ eventType, timestamp: t(when) });
const placed = (workDate, shift = day) => ({ ok: true, workDate, shiftStart: shift.startTime, shiftEnd: shift.endTime });
const fix = (events, eventType, when, shift = day) => placeCorrection(events, add(eventType, when), shift);
assert.deepEqual(fix([in9], 'checked-out', '2026-12-04 00:30'), placed('2026-12-03'));
assert.deepEqual(fix([in9], 'checked-out', '2026-12-03 17:00', night), placed('2026-12-03'));
assert.equal(fix([in9], 'checked-in', '2026-12-03 11:00').error, 'Worker is already checked in at that time');
assert.equal(fix([in9], 'checked-in', '2026-12-03 08:00').error, 'There is already a check-in right after that time');
assert.equal(fix([], 'checked-out', '2026-12-03 17:00').error, 'There is no check-in before that time');
assert.equal(fix([in9], 'checked-out', '2026-12-04 07:00').error, 'There is no check-in before that time');
assert.equal(fix([in9, out5], 'checked-out', '2026-12-03 13:00').error, 'There is already a check-out right after that time');
assert.deepEqual(fix([in9, out5], 'lunch-break', '2026-12-03 13:00'), placed('2026-12-03'));
assert.equal(fix([in9, lunch1, out5], 'checked-in', '2026-12-03 14:00').ok, true);
assert.equal(fix([], 'lunch-break', '2026-12-03 13:00').error, 'There is no check-in before that time');
assert.deepEqual(fix([], 'checked-in', '2026-12-03 09:00'), placed('2026-12-03'));
// A forgotten check-in can be added even though the next day already has one
assert.deepEqual(fix([ev('checked-in', '2026-12-04 09:00')], 'checked-in', '2026-12-03 09:00'), placed('2026-12-03'));

// After coming back, a check-out that could just as well be tomorrow's arrival goes to a supervisor
const reopened = [in9, out5, ev('checked-in', '2026-12-03 17:04')];
assert.deepEqual(run(reopened, '2026-12-04 05:30'), ok('checked-out', '2026-12-03', ['unclear_checkout']));
assert.deepEqual(run(reopened, '2026-12-04 03:00'), ok('checked-out', '2026-12-03', ['unclear_checkout']));
assert.deepEqual(run(reopened, '2026-12-04 02:59'), ok('checked-out', '2026-12-03'));
assert.deepEqual(run(reopened, '2026-12-03 23:00'), ok('checked-out', '2026-12-03'));
// A night worker who stepped out and finishes the shift is not unclear
assert.deepEqual(run([nightIn, nightOut, ev('checked-in', '2026-12-04 01:30', '2026-12-03', night)], '2026-12-04 06:00', 'auto', night), ok('checked-out', '2026-12-03', [], null, night));

// A back-dated check-in takes the shift the worker was on then, not just today's
const pick = (when, current, before, after) => shiftForNewDay(t(when), current, before, after);
assert.deepEqual(pick('2026-12-02 20:00', day, night, undefined), night); // moved to days since
assert.deepEqual(pick('2026-12-02 20:00', day, night, day), night);
assert.deepEqual(pick('2026-12-03 09:00', day, night, undefined), day); // first day on the new shift
assert.deepEqual(pick('2026-12-02 09:30', day, night, night), night); // inside an unchanged run
assert.deepEqual(pick('2026-12-02 20:00', day, undefined, undefined), day); // no history
assert.deepEqual(fix([], 'checked-in', '2026-12-03 09:00'), placed('2026-12-03'));
assert.deepEqual(placeCorrection([], add('checked-in', '2026-12-02 20:00'), day, night), placed('2026-12-02', night));

console.log('punch rule checks passed');
