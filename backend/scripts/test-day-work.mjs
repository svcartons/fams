/**
 * Regression: hours worked in a day (actual lunch, paid tea) and the 10 hour day.
 * Run: cd backend && npm run build && node scripts/test-day-work.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeDayWork, splitRegularAndOvertime } = require('../dist/utils/attendanceCalc.js');
const { SETTINGS_DEFAULTS } = require('../dist/utils/settingsDefaults.js');
const { buildPayrollSettings, computeDailyPayFromSplit } = require('../dist/utils/payrollRules.js');

const ev = (eventType) => (hm) => ({ eventType, timestamp: new Date(`2026-12-03T${hm}:00+05:30`) });
const [into, out, lunch, tea] = ['checked-in', 'checked-out', 'lunch-break', 'tea-break'].map(ev);
const on = { deductBreaks: true };
const h = (events, settings) => computeDayWork(events, settings).workedHours;

assert.equal(h([into('09:00'), out('18:00')], on), 9);
assert.equal(h([into('09:00'), lunch('13:00'), into('13:47'), out('18:00')], on), 8.22);
assert.equal(h([into('09:00'), lunch('13:00'), into('13:47'), out('18:00')], { deductBreaks: false }), 9);
assert.equal(h([into('09:00'), tea('11:00'), out('18:00')], on), 9); // tea is paid
assert.equal(h([into('09:00'), lunch('13:00')], on), 4); // never came back
assert.equal(computeDayWork([into('09:00'), lunch('13:00')], on).status, 'incomplete');
assert.equal(h([into('09:00'), lunch('13:00'), out('18:00')], on), 4); // no return recorded
assert.equal(computeDayWork([into('09:00'), lunch('13:00'), out('18:00')], on).status, 'complete');
// A second shift the same day adds up; time between the two does not
assert.equal(h([into('06:00'), out('08:00'), into('09:00'), out('10:00')], on), 3);

assert.deepEqual(splitRegularAndOvertime(12, 10, 10), { regularHours: 10, overtimeHours: 2 });
assert.equal(SETTINGS_DEFAULTS.standardWorkHours, '10');
assert.equal(SETTINGS_DEFAULTS.overtimeThreshold, '10');
const ps = buildPayrollSettings({});
assert.equal(ps.overtimeThreshold, 10);
assert.equal(computeDailyPayFromSplit(10, 2, '2026-12-03', { dailyWage: 500, overtimeRate: 80 }, ps).gross, 660);

console.log('day work checks passed');
