/**
 * Night shifts end to end without a database: kiosk scans → work date → hours → overtime → pay,
 * for shifts that cross midnight, in Indian time.
 * Run: cd backend && npm run build && node scripts/test-night-shift.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { canStillArrive, decidePunch, currentStatus, forgottenShifts, liveWorkDate, pastShiftEnd } = require('../dist/modules/punches/punchRules.js');
const { computeDayWork } = require('../dist/utils/attendanceCalc.js');
const { buildPayrollSettings, computeDailyPayFromSplit, dayRules } = require('../dist/utils/payrollRules.js');
const { shiftHours } = require('../dist/utils/shiftTimes.js');

const t = (s) => new Date(s.replace(' ', 'T') + ':00+05:30');
const night = { startTime: '20:00', endTime: '06:00' };
const late = { startTime: '22:00', endTime: '06:00' };
const worker = { dailyWage: 1000, overtimeRate: 100 };
// Defaults, no tax, Sunday off only, one holiday
const ps = buildPayrollSettings({ payroll_tax_rate: '0', weekly_off_days: '0', holiday_calendar: '["2026-12-25"]' });

/** Feeds scans to the kiosk rules one by one, like the kiosk does. `[when, requested]` or just `when`. */
function scan(shift, ...scans) {
  const events = [];
  for (const s of scans) {
    const [when, requested = 'auto'] = Array.isArray(s) ? s : [s];
    const d = decidePunch({ requested, events, at: t(when), shift });
    assert.ok(d.ok, `${when}: ${d.error}`);
    events.push({ eventType: d.eventType, timestamp: t(when), workDate: d.workDate, shiftStart: d.shiftStart, shiftEnd: d.shiftEnd });
  }
  return events;
}

/** Each work day's hours and pay, as the salary report works them out. */
function days(shift, events, now) {
  const byDay = new Map();
  for (const e of events) byDay.set(e.workDate, [...(byDay.get(e.workDate) ?? []), e]);
  return Object.fromEntries([...byDay].map(([date, list]) => {
    const w = computeDayWork(list, dayRules(ps, shift), now);
    const pay = computeDailyPayFromSplit(w.regularHours, w.overtimeHours, date, worker, ps, shiftHours(shift));
    return [date, { reg: pay.regularHours, ot: pay.overtimeHours, gross: pay.gross, status: w.status, late: w.lateMinutes, early: w.earlyMinutes }];
  }));
}
const one = (shift, ...scans) => Object.values(days(shift, scan(shift, ...scans)));

// A. On time, a little early in and late out: the whole night is one work day, the day it started
assert.deepEqual(days(night, scan(night, '2026-12-01 19:50', '2026-12-02 06:10')),
  { '2026-12-01': { reg: 10, ot: 0.25, gross: 1025, status: 'complete', late: 0, early: 0 } });

// No punch: not in yet until that day's own shift ends, absent after it
const day = { startTime: '08:00', endTime: '17:00' };
assert.equal(canStillArrive('2026-12-01', t('2026-12-01 09:00'), day), true);
assert.equal(canStillArrive('2026-12-01', t('2026-12-01 17:01'), day), false);
assert.equal(canStillArrive('2026-12-01', t('2026-12-01 09:00'), night), true, 'a night shift has not begun');
assert.equal(canStillArrive('2026-12-01', t('2026-12-02 05:59'), night), true);
assert.equal(canStillArrive('2026-12-01', t('2026-12-02 06:01'), night), false);

// B. Inside the grace minutes: full night
assert.deepEqual(one(night, '2026-12-01 20:08', '2026-12-02 06:00'), [{ reg: 10, ot: 0, gross: 1000, status: 'complete', late: 0, early: 0 }]);

// C. Arriving after midnight still belongs to the night that started the evening before
assert.deepEqual(days(night, scan(night, '2026-12-02 00:30', '2026-12-02 06:00')),
  { '2026-12-01': { reg: 5.5, ot: 0, gross: 550, status: 'complete', late: 270, early: 0 } });

// D. A tea break after midnight is paid
assert.deepEqual(one(night, '2026-12-01 20:00', ['2026-12-02 01:00', 'tea-break'], '2026-12-02 01:15', '2026-12-02 06:00'),
  [{ reg: 10, ot: 0, gross: 1000, status: 'complete', late: 0, early: 0 }]);

// E. A 45-minute lunch across 02:00: 30 minutes paid
assert.deepEqual(one(night, '2026-12-01 20:00', ['2026-12-02 02:00', 'lunch-break'], ['2026-12-02 02:45', 'lunch-break'], '2026-12-02 06:00'),
  [{ reg: 9.75, ot: 0, gross: 975, status: 'complete', late: 0, early: 0 }]);

// F. Leaving at 04:00
assert.deepEqual(one(night, '2026-12-01 20:00', '2026-12-02 04:00'), [{ reg: 8, ot: 0, gross: 800, status: 'complete', late: 0, early: 120 }]);

// G. Staying until 09:00 is three hours of overtime
assert.deepEqual(one(night, '2026-12-01 20:00', '2026-12-02 09:00'), [{ reg: 10, ot: 3, gross: 1300, status: 'complete', late: 0, early: 0 }]);

// H. Forgot to check out: the next evening's scan starts a new night, and the forgotten one is flagged
const forgot = scan(night, '2026-12-01 20:00', '2026-12-02 20:05', '2026-12-03 06:00');
assert.deepEqual(forgot.map((e) => [e.eventType, e.workDate]),
  [['checked-in', '2026-12-01'], ['checked-in', '2026-12-02'], ['checked-out', '2026-12-02']]);
assert.equal(days(night, forgot)['2026-12-01'].status, 'incomplete');
assert.deepEqual(forgottenShifts(forgot, t('2026-12-03 07:00'), night).map((e) => e.workDate), ['2026-12-01']);

// I. The night of 31 December is paid in December
assert.deepEqual(Object.keys(days(night, scan(night, '2026-12-31 20:00', '2027-01-01 06:00'))), ['2026-12-31']);

// J. Weekly off follows the day the night started: Saturday night is normal, Sunday night is the off day
assert.equal(one(night, '2026-12-05 20:00', '2026-12-06 06:00')[0].gross, 1000); // Sat → Sun
assert.equal(one(night, '2026-12-06 20:00', '2026-12-07 06:00')[0].gross, 1500); // Sun → Mon

// K. Holiday follows the day the night started too
assert.equal(one(night, '2026-12-24 20:00', '2026-12-25 06:00')[0].gross, 1000);
assert.equal(one(night, '2026-12-25 20:00', '2026-12-26 06:00')[0].gross, 2000);

// L. A 22:00 to 06:00 shift
assert.deepEqual(one(late, '2026-12-01 21:55', '2026-12-02 06:00'), [{ reg: 8, ot: 0, gross: 1000, status: 'complete', late: 0, early: 0 }]);
assert.equal(one(late, '2026-12-01 23:30', '2026-12-02 06:00')[0].late, 90);

// M. Arriving in the afternoon for the night shift: the extra hours are overtime on that night
assert.deepEqual(one(night, '2026-12-01 14:30', '2026-12-02 06:00'), [{ reg: 10, ot: 5.5, gross: 1550, status: 'complete', late: 0, early: 0 }]);

// N. Mid-shift after midnight: still at work, hours count up to now
const running = scan(night, '2026-12-01 20:00');
assert.equal(currentStatus(running, t('2026-12-02 02:00'), '2026-12-02', night), 'checked-in');
assert.deepEqual(days(night, running, t('2026-12-02 02:00'))['2026-12-01'], { reg: 6, ot: 0, gross: 600, status: 'incomplete', late: 0, early: 0 });

// O. A week of nights adds up
const week = scan(night, ...['01', '02', '03', '04', '05'].flatMap((d) => [`2026-12-${d} 20:00`, `2026-12-${String(+d + 1).padStart(2, '0')} 06:00`]));
const w = Object.values(days(night, week));
assert.equal(w.length, 5);
assert.equal(w.reduce((s, d) => s + d.gross, 0), 5000);

// P. Today screen: a night is read as one work day until the next night could begin
const lateNight = scan(night, '2026-12-01 20:25');
assert.equal(liveWorkDate(lateNight, t('2026-12-02 02:00'), '2026-12-02', night), '2026-12-01'); // still at work after midnight
const leftAt4 = scan(night, '2026-12-01 20:25', '2026-12-02 04:00');
assert.equal(liveWorkDate(leftAt4, t('2026-12-02 04:30'), '2026-12-02', night), '2026-12-01');
assert.equal(currentStatus(leftAt4, t('2026-12-02 04:30'), '2026-12-02', night), 'checked-out'); // not "absent"
assert.equal(currentStatus(leftAt4, t('2026-12-02 10:00'), '2026-12-02', night), 'checked-out');
// From 14:00 the next night could begin: they are due again, not out
assert.equal(liveWorkDate(leftAt4, t('2026-12-02 14:00'), '2026-12-02', night), '2026-12-02');
assert.equal(currentStatus(leftAt4, t('2026-12-02 14:00'), '2026-12-02', night), 'absent');
// Day shift: checked out stays checked out until 03:00, then a new day begins
const dayShift = { startTime: '09:00', endTime: '17:00' };
const dayDone = scan(dayShift, '2026-12-01 09:00', '2026-12-01 17:00');
assert.equal(currentStatus(dayDone, t('2026-12-01 23:00'), '2026-12-01', dayShift), 'checked-out');
assert.equal(currentStatus(dayDone, t('2026-12-02 02:59'), '2026-12-02', dayShift), 'checked-out');
assert.equal(currentStatus(dayDone, t('2026-12-02 03:00'), '2026-12-02', dayShift), 'absent');
// Nobody yet: today
assert.equal(liveWorkDate([], t('2026-12-02 02:00'), '2026-12-02', night), '2026-12-02');

// Q. Missed punch: still checked in after the shift ended, not merely still at work
assert.equal(pastShiftEnd(lateNight, t('2026-12-02 02:00'), night), false); // working
assert.equal(pastShiftEnd(lateNight, t('2026-12-02 06:00'), night), false); // ends now
assert.equal(pastShiftEnd(lateNight, t('2026-12-02 06:01'), night), true); // forgot, after midnight
assert.equal(pastShiftEnd(leftAt4, t('2026-12-02 07:00'), night), false); // checked out
assert.equal(pastShiftEnd(lateNight, t('2026-12-02 17:01'), night), false); // past the deadline: Review handles it
assert.equal(pastShiftEnd(scan(dayShift, '2026-12-01 09:00'), t('2026-12-01 12:00'), dayShift), false);
assert.equal(pastShiftEnd(scan(dayShift, '2026-12-01 09:00'), t('2026-12-01 17:30'), dayShift), true);

console.log('night shift checks passed');
