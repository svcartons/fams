/**
 * Regression: a day's normal time, overtime and pay follow the worker's shift, with 30 paid lunch minutes.
 * Run: cd backend && npm run build && node scripts/test-day-work.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeDayWork, splitRegularAndOvertime } = require('../dist/utils/attendanceCalc.js');
const { SETTINGS_DEFAULTS } = require('../dist/utils/settingsDefaults.js');
const { buildPayrollSettings, computeDailyPayFromSplit } = require('../dist/utils/payrollRules.js');
const { shiftHours } = require('../dist/utils/shiftTimes.js');

const day = { startTime: '09:00', endTime: '17:00' };
const night = { startTime: '20:00', endTime: '06:00' };
/** Indian time; "+02:00" is two o'clock the next morning. */
const at = (hm) => {
  const next = hm.startsWith('+');
  return new Date(`2026-12-0${next ? 4 : 3}T${next ? hm.slice(1) : hm}:00+05:30`);
};
const ev = (eventType, shift) => (hm) => ({ eventType, timestamp: at(hm), workDate: '2026-12-03', shiftStart: shift.startTime, shiftEnd: shift.endTime });
const [into, out, lunch, tea] = ['checked-in', 'checked-out', 'lunch-break', 'tea-break'].map((t) => ev(t, day));
const on = { deductBreaks: true, paidLunchMs: 30 * 60000, shift: day };
const hours = (events, rules = on, now) => {
  const d = computeDayWork(events, rules, now);
  assert.equal(d.workedHours, parseFloat((d.regularHours + d.overtimeHours).toFixed(2)));
  return [d.regularHours, d.overtimeHours];
};

const ps = buildPayrollSettings({});
const worker = { dailyWage: 800, overtimeRate: 100 };
const pay = (events) => {
  const [regular, overtime] = hours(events);
  return computeDailyPayFromSplit(regular, overtime, '2026-12-03', worker, ps, shiftHours(day));
};

assert.equal(shiftHours(day), 8);
assert.equal(shiftHours(night), 10);

// The factory's examples
assert.deepEqual(hours([into('09:00'), out('17:00')]), [8, 0]);
assert.equal(pay([into('09:00'), out('17:00')]).gross, 800);
assert.deepEqual(hours([into('09:00'), lunch('13:00'), into('13:30'), out('17:00')]), [8, 0]);
assert.equal(pay([into('09:00'), lunch('13:00'), into('13:30'), out('17:00')]).gross, 800);
assert.deepEqual(hours([into('09:00'), lunch('13:00'), into('13:45'), out('17:00')]), [7.75, 0]);
assert.equal(pay([into('09:00'), lunch('13:00'), into('13:45'), out('17:00')]).gross, 775);
assert.deepEqual(hours([into('12:00'), out('20:00')]), [5, 3]);
assert.equal(pay([into('12:00'), out('20:00')]).gross, 800); // 5/8 of 800 plus 3 h at 100
assert.deepEqual(hours([into('07:00'), out('17:00')]), [8, 2]);
assert.deepEqual(hours([into('18:00'), out('21:00')]), [0, 3]);
assert.equal(pay([into('18:00'), out('21:00')]).gross, 300);
assert.deepEqual(hours([into('09:00'), out('+02:00')]), [8, 9]);
assert.deepEqual(hours([into('09:00')]), [0, 0]); // forgot to check out

// A shift that is not a round quarter hour still pays the full wage when worked in full
assert.equal(computeDailyPayFromSplit(8.33, 0, '2026-12-03', worker, ps, shiftHours({ startTime: '09:00', endTime: '17:20' })).gross, 800);

// Lunch
assert.deepEqual(hours([into('09:00'), lunch('13:00'), into('13:20'), out('17:00')]), [8, 0]); // short lunch costs nothing
assert.deepEqual(hours([into('09:00'), lunch('12:00'), into('12:20'), lunch('15:00'), into('15:20'), out('17:00')]), [7.83, 0]); // shared 30
assert.deepEqual(hours([into('09:00'), out('17:00'), into('17:00'), lunch('19:00'), into('19:30'), out('21:00')]), [8, 3.5]); // overtime lunch unpaid
assert.deepEqual(hours([into('09:00'), lunch('16:50'), into('17:20'), out('19:00')]), [8, 1.67]); // only the part inside the shift
assert.deepEqual(hours([into('09:00'), lunch('13:00')]), [4, 0]); // never came back
assert.equal(computeDayWork([into('09:00'), lunch('13:00')], on).status, 'incomplete');
assert.deepEqual(hours([into('09:00'), lunch('13:00'), out('17:00')]), [4, 0]); // no return recorded
assert.deepEqual(hours([into('09:00'), tea('11:00'), out('17:00')]), [8, 0]); // tea is paid
const allPaid = { ...on, deductBreaks: false };
assert.deepEqual(hours([into('09:00'), lunch('13:00'), into('14:30'), out('17:00')], allPaid), [8, 0]);
assert.deepEqual(hours([into('09:00'), lunch('13:00')], allPaid), [4, 0]); // never came back: still unpaid
// Time away between a check-out and the next check-in is never paid
assert.deepEqual(hours([into('06:00'), out('08:00'), into('09:00'), out('10:00')]), [1, 2]);

// Night shift, and punches saved without shift times
const n = ['checked-in', 'checked-out'].map((t) => ev(t, night));
assert.deepEqual(hours([n[0]('20:00'), n[1]('+06:00')]), [10, 0]);
assert.deepEqual(hours([n[0]('+01:00'), n[1]('+07:00')]), [5, 1]);
const bare = (eventType, hm) => ({ eventType, timestamp: at(hm), workDate: '2026-12-03' });
assert.deepEqual(hours([bare('checked-in', '20:00'), bare('checked-out', '+06:00')], { ...on, shift: night }), [10, 0]);
// A recorded shift wins over the worker's current one
assert.deepEqual(hours([into('09:00'), out('17:00')], { ...on, shift: night }), [8, 0]);

// A day still running counts up to now; once it can no longer be checked out it does not
assert.deepEqual(hours([into('09:00')], on, at('12:00')), [3, 0]);
assert.deepEqual(hours([n[0]('20:00')], on, at('+02:00')), [6, 0]);
assert.deepEqual(hours([into('09:00')], on, at('+07:00')), [0, 0]);
assert.deepEqual(hours([into('09:00'), lunch('13:00')], on, at('15:00')), [4, 0]);
assert.deepEqual(hours([into('09:00'), lunch('13:00')], allPaid, at('15:00')), [6, 0]);

// Grace: a little late in or a little early out still counts from the shift start or to its end
const graced = { ...on, lateGraceMs: 10 * 60000, earlyLeaveGraceMs: 15 * 60000 };
const day$ = (events, rules = graced, now) => computeDayWork(events, rules, now);
assert.deepEqual(hours([into('09:10'), out('17:00')], graced), [8, 0]);
assert.equal(day$([into('09:10'), out('17:00')]).late, false);
assert.deepEqual(hours([into('09:11'), out('17:00')], graced), [7.82, 0]);
assert.equal(day$([into('09:11'), out('17:00')]).late, true);
assert.equal(day$([into('09:11'), out('17:00')]).lateMinutes, 11);
assert.deepEqual(hours([into('09:00'), out('16:45')], graced), [8, 0]);
assert.equal(day$([into('09:00'), out('16:45')]).leftEarly, false);
assert.equal(day$([into('09:00'), out('16:40')]).leftEarly, true);
assert.equal(day$([into('09:00'), out('16:40')]).earlyMinutes, 20);
assert.deepEqual(hours([into('09:00'), out('16:40')], graced), [7.67, 0]);
// Early arrival and overtime are untouched; a day still running is never "left early"
assert.deepEqual(hours([into('08:30'), out('18:00')], graced), [8, 1.5]);
assert.equal(day$([into('09:00')], graced, at('12:00')).leftEarly, false);
// Lunch out and back is not the day's end
assert.deepEqual(hours([into('09:05'), lunch('13:00'), into('13:30'), out('16:50')], graced), [8, 0]);
// Night shift: 20:08 counts from 20:00, leaving at 05:50 counts to 06:00
assert.deepEqual(hours([n[0]('20:08'), n[1]('+05:50')], { ...graced, shift: night }), [10, 0]);
// Without grace nothing changes
assert.deepEqual(hours([into('09:10'), out('17:00')]), [7.83, 0]);
assert.equal(computeDayWork([into('09:10'), out('17:00')], on).late, true);
assert.equal(computeDayWork([], graced).late, false);

// Hours entered as a single total split at the shift length
assert.deepEqual(splitRegularAndOvertime(11, 8), { regularHours: 8, overtimeHours: 3 });
assert.deepEqual(splitRegularAndOvertime(5, 8), { regularHours: 5, overtimeHours: 0 });
assert.equal(SETTINGS_DEFAULTS.lunchBreakDuration, '30');
assert.equal(SETTINGS_DEFAULTS.overtimeThreshold, '10');
assert.equal('standardWorkHours' in SETTINGS_DEFAULTS, false);
assert.equal(ps.lunchBreakDurationMs, 30 * 60000);

console.log('day work checks passed');
