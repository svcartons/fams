import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readSignup } = require('../dist/utils/signupInput.js');
const { buildPayrollSettings, computeDailyPayFromSplit } = require('../dist/utils/payrollRules.js');

const good = {
  companyName: ' Acme Cartons ', name: 'Asha', mobile: '+91 98765 43210', username: 'asha.acme', password: 'long-password-1',
  shifts: [{ name: 'Day', startTime: '09:00', endTime: '18:00', workers: 40 }],
  lunchMinutes: 30, weeklyOff: [0], offDayPay: 2, holidayPay: null, holidays: ['2027-01-26'],
};
const read = readSignup(good);
assert.equal(read.error, undefined);
assert.equal(read.value.companyName, 'Acme Cartons');
assert.equal(read.value.mobile, '9876543210');
assert.deepEqual(read.value.shifts, [{ name: 'Day', startTime: '09:00', endTime: '18:00', capacity: 40 }]);
assert.deepEqual(read.value.settings, {
  lunchBreakDuration: '30', weekly_off_days: '0', weekendOT: 'true', weekendMultiplier: '2',
  holidayPay: 'false', holiday_calendar: '["2027-01-26"]', payroll_tax_rate: '0',
});

for (const [change, word] of [
  [{ companyName: '' }, 'company'],
  [{ name: ' ' }, 'your name'],
  [{ mobile: '12345' }, 'mobile'],
  [{ username: 'a b' }, 'username'],
  [{ password: 'short' }, 'password'],
  [{ password: 'x'.repeat(80) }, 'password'],
  [{ shifts: [] }, 'shift'],
  [{ shifts: [{ name: 'Day', startTime: '9', endTime: '18:00', workers: 4 }] }, 'shift'],
  [{ shifts: [{ name: 'Day', startTime: '09:00', endTime: '09:00', workers: 4 }] }, 'shift'],
  [{ shifts: [{ name: 'Day', startTime: '09:00', endTime: '18:00', workers: 0 }] }, 'workers'],
  [{ lunchMinutes: 500 }, 'lunch'],
  [{ weeklyOff: [7] }, 'weekly off'],
  [{ offDayPay: 0.5 }, 'extra pay'],
  [{ holidays: ['26-01-2027'] }, 'holiday'],
]) {
  const { error } = readSignup({ ...good, ...change });
  assert.ok(error?.toLowerCase().includes(word), `${JSON.stringify(change)} -> ${error}`);
}
assert.ok(readSignup(null).error);

// The other questions are optional and only saved
assert.deepEqual(read.value.answers, {});
assert.deepEqual(
  readSignup({ ...good, answers: { payType: ' Monthly ', address: '', email: 'a@b.co', somethingElse: 'x', under18: 5 } }).value.answers,
  { email: 'a@b.co', payType: 'Monthly' },
);
assert.ok(readSignup({ ...good, answers: { address: 'x'.repeat(301) } }).error);
assert.ok(readSignup({ ...good, answers: 'text' }).error);

// Weekly off day: Saturday 2026-12-12, Sunday 2026-12-13
const pay = (date, settings) =>
  computeDailyPayFromSplit(8, 0, date, { dailyWage: 800, overtimeRate: 0 }, buildPayrollSettings(settings), 8).basePay;
assert.equal(pay('2026-12-12', {}), 1200); // not chosen: Saturday and Sunday, as before
assert.equal(pay('2026-12-13', {}), 1200);
assert.equal(pay('2026-12-12', { weekly_off_days: '0' }), 800);
assert.equal(pay('2026-12-13', { weekly_off_days: '0' }), 1200);
assert.equal(pay('2026-12-13', { weekly_off_days: '' }), 800);

console.log('sign-up input checks passed');
