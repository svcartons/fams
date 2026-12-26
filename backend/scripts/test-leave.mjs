/** Rules for leave, holidays and the pay they add. No database. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { offPay, paidPart, leaveDates, daysUsed, readLeave, addDays } = require('../dist/modules/leave/rules.js');
const { readHolidays, isRealDate } = require('../dist/utils/holidays.js');
const { buildPayrollSettings } = require('../dist/utils/payrollRules.js');

// Every mix of work, holiday and leave. Wage 700. [work already paid, paid holiday, leave] -> [holiday pay, leave pay]
const full = { size: 1, paid: 1 }, unpaid = { size: 1, paid: 0 }, partly = { size: 1, paid: 0.5 }, half = { size: 0.5, paid: 0.5 }, halfUnpaid = { size: 0.5, paid: 0 };
for (const [basePay, paidHoliday, leave, holidayPay, leavePay] of [
  [0, false, null, 0, 0],        // absent
  [700, false, null, 0, 0],      // worked
  [0, true, null, 700, 0],       // holiday at home
  [1400, true, null, 0, 0],      // worked the holiday at double pay: not paid a third time
  [350, true, null, 350, 0],     // came in briefly on a holiday: never less than staying home
  [0, true, full, 700, 0],       // holiday inside leave: the holiday pays, the leave does not
  [0, false, full, 0, 700],
  [0, false, unpaid, 0, 0],
  [0, false, partly, 0, 350],    // only half a paid day was left
  [0, false, half, 0, 350],
  [350, false, half, 0, 350],    // half worked, half leave: one full day
  [500, false, half, 0, 200],    // stayed longer: still one day's wage, not more
  [700, false, half, 0, 0],
  [1050, false, half, 0, 0],     // weekly-off rate is never cut down
  [350, false, halfUnpaid, 0, 0],
  [87.5, false, full, 0, 612.5], // called in for an hour on leave
]) assert.deepEqual(offPay({ basePay, dailyWage: 700, paidHoliday, leave }), { holidayPay, leavePay }, JSON.stringify([basePay, paidHoliday, leave]));
// To the paisa, with no floating point dust
assert.deepEqual(offPay({ basePay: 0, dailyWage: 433.33, paidHoliday: false, leave: half }), { holidayPay: 0, leavePay: 216.67 });
assert.deepEqual(offPay({ basePay: 0.1, dailyWage: 0.3, paidHoliday: true }), { holidayPay: 0.2, leavePay: 0 });

assert.deepEqual([[1, 5], [1, 1], [1, 0.5], [1, 0], [0.5, 0.5], [0.5, 0], [1, -1]].map(([s, l]) => paidPart(s, l)), [1, 1, 0.5, 0, 0.5, 0, 0]);

// 25 to 31 January 2027, Sunday off, Republic Day paid
assert.deepEqual(leaveDates('2027-01-25', '2027-01-31', [0], ['2027-01-26']), {
  dates: ['2027-01-25', '2027-01-27', '2027-01-28', '2027-01-29', '2027-01-30'],
  skipped: [{ date: '2027-01-26', why: 'holiday' }, { date: '2027-01-31', why: 'weekly-off' }],
});
assert.deepEqual(leaveDates('2027-12-31', '2028-01-01', [], []).dates, ['2027-12-31', '2028-01-01']);
assert.equal(leaveDates('2028-02-28', '2028-03-01', [], []).dates.length, 3, 'leap year');
assert.equal(daysUsed([{ date: '2027-01-26', paid: 1 }, { date: '2027-02-01', paid: 0.5 }, { date: '2026-12-31', paid: 1 }], '2027', ['2027-01-26']), 0.5, 'a day that became a holiday is given back');

const ok = { employeeCode: 'W1', from: '2027-01-04', to: '2027-01-05', paid: true };
const today = '2026-12-26';
assert.deepEqual(readLeave(ok, today).value, { ...ok, size: 1, note: null, preview: false });
assert.equal(readLeave({ ...ok, half: true, to: '2027-03-01' }, today).value.to, ok.from, 'half a day is one date');
for (const bad of [null, {}, { ...ok, employeeCode: '' }, { ...ok, from: '2027-02-30' }, { ...ok, to: '2027-01-03' }, { ...ok, to: '2027-06-01' }, { ...ok, paid: 'yes' },
  { ...ok, from: '2020-01-01', to: '2020-01-01' }, { ...ok, from: '2030-01-01', to: '2030-01-01' }, { ...ok, note: 'x'.repeat(201) }]) assert.equal(readLeave(bad, today).ok, false, JSON.stringify(bad));
assert.equal(addDays('2026-12-31', 1), '2027-01-01');

// Dates saved before holidays had names keep today's pay: unpaid until the owner says so
assert.deepEqual(readHolidays('["2027-01-26"]'), [{ date: '2027-01-26', name: 'Holiday', paid: false }]);
assert.deepEqual(readHolidays(undefined), []);
for (const broken of ['{', '{}', '[1]', '[null]', '[{"date":"soon"}]']) assert.equal(readHolidays(broken), null, 'damage is noticed, not read as an empty calendar');
const ps = buildPayrollSettings({ holiday_calendar: '["2027-01-14",{"date":"2027-01-26","name":"Republic Day","paid":true}]' });
assert.deepEqual([ps.holidays, ps.paidHolidays], [['2027-01-14', '2027-01-26'], ['2027-01-26']]);
assert.equal(isRealDate('2027-02-29'), false);
console.log('leave rules: ok');
