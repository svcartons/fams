// A payslip shows the month's own figures, line by line, or is not made.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { payslipFor, readFactory } = require('../dist/modules/payslips/rules.js');

const month = { from: '2027-01-01', to: '2027-01-31', lastDay: '2027-01-31', weeklyOffDays: [0], holidays: [{ date: '2027-01-26', name: 'Republic Day', paid: true }, { date: '2027-01-14', name: 'Pongal', paid: false }] };
const worker = { shift: { startTime: '09:00', endTime: '17:00' }, joined: '2027-01-04', leftOn: null, leaveLeft: 9.5, leaveDays: [{ date: '2027-01-11', size: 1, paid: 1 }, { date: '2027-01-12', size: 1, paid: 0 }, { date: '2027-01-13', size: 0.5, paid: 0.5 }] };
const day = (date, o) => ({ date, regularHours: 0, overtimeHours: 0, hours: 0, regularPay: 0, overtimePay: 0, holidayPay: 0, leavePay: 0, dayPay: 0, tax: 0, net: 0, status: 'complete', isOverridden: false, ...o });
const d = (n) => `2027-01-${String(n).padStart(2, '0')}`;
const breakdown = [
  day(d(4), { regularHours: 8, hours: 10, overtimeHours: 2, regularPay: 700, overtimePay: 220 }),
  day(d(5), { regularHours: 8, hours: 8, regularPay: 700 }),
  day(d(6), { regularHours: 5.25, hours: 5.25, regularPay: 459.38 }),
  day(d(7), { status: 'incomplete' }),
  day(d(10), { regularHours: 8, hours: 8, regularPay: 1050 }), // a Sunday at 1.5
  day(d(11), { leavePay: 700, status: 'leave' }),
  day(d(12), { status: 'leave' }),
  day(d(13), { regularHours: 4, hours: 4, regularPay: 350, leavePay: 350 }),
  day(d(26), { holidayPay: 700, status: 'holiday' }),
];
const record = {
  employeeCode: 'W1', name: 'Test', department: 'Packing', dailyWage: 700, overtimeRate: 110, dailyBreakdown: breakdown,
  baseSalary: 3259.38, overtimeHours: 2, overtimePay: 220, paidHolidays: 1, holidayPay: 700, leaveDays: 2.5, paidLeaveDays: 1.5, leavePay: 1050,
  salary: 5229.38, tax: 29.38, net: 5200, advanceDeducted: 2000, finalPay: 3200, advanceOwed: 4000,
};
const slip = payslipFor(record, month, worker);
assert.deepEqual(slip.earned, [
  { kind: 'fullDays', days: 2, rate: 700, amount: 1400 },
  { kind: 'partDays', days: 2, hours: 9.25, amount: 809.38 },
  { kind: 'offDays', days: 1, hours: 8, amount: 1050 },
  { kind: 'holiday', days: 1, rate: 700, amount: 700 },
  { kind: 'leave', days: 1.5, rate: 700, amount: 1050 },
  { kind: 'overtime', hours: 2, rate: 110, amount: 220 },
]);
assert.deepEqual(slip.taken, [{ kind: 'tax', amount: 29.38 }, { kind: 'advance', amount: 2000 }]);
assert.deepEqual([slip.totalEarned, slip.totalTaken, slip.toPay], [5229.38, 2029.38, 3200]);
assert.deepEqual(slip.advance, { before: 6000, left: 4000 });
assert.deepEqual(slip.leave, { used: 2.5, left: 9.5 });
assert.equal(slip.days.length, 31);
const on = (n) => slip.days[n - 1];
assert.deepEqual([1, 3, 4, 7, 8, 10, 11, 12, 13, 14, 17, 26].map(on), ['', '', 'P', 'M', 'A', 'P', 'L', 'U', 'h', 'N', 'W', 'H']);

// One paisa out anywhere, and there is no payslip
for (const key of ['salary', 'finalPay', 'overtimePay', 'holidayPay', 'leavePay', 'tax', 'advanceDeducted']) {
  assert.equal(payslipFor({ ...record, [key]: record[key] + 0.01 }, month, worker), null, key);
}
// Bonus and deductions are lines of their own, and part of the same sum
const item = (kind, amount, reason) => ({ id: reason, kind, amount, reason });
const extra = { ...record, payItems: [item('bonus', 1000, 'Diwali'), item('deduction', 250.5, 'Canteen')], bonus: 1000, deductions: 250.5, finalPay: 3949.5 };
const more = payslipFor(extra, month, worker);
assert.deepEqual(more.earned.at(-1), { kind: 'bonus', reason: 'Diwali', amount: 1000 });
assert.deepEqual(more.taken.at(-1), { kind: 'deduction', reason: 'Canteen', amount: 250.5 });
assert.deepEqual([more.totalEarned, more.totalTaken, more.toPay], [6229.38, 2279.88, 3949.5]);
for (const key of ['bonus', 'finalPay']) assert.equal(payslipFor({ ...extra, [key]: extra[key] + 0.01 }, month, worker), null, key);
const many = payslipFor({ ...record, payItems: [1, 2, 3].map((n) => item('bonus', 100, `b${n}`)), bonus: 300, deductions: 0, finalPay: 3500 }, month, worker);
assert.deepEqual(many.earned.at(-1), { kind: 'bonus', amount: 300 }, 'many become one line');

// A rate is shown only when it explains the amount
assert.equal(payslipFor({ ...record, overtimeRate: 90 }, month, worker).earned.find((l) => l.kind === 'overtime').rate, undefined);
// Closed early, or left: no marks after that day
assert.equal(payslipFor(record, { ...month, lastDay: d(20) }, worker).days[21], '');
assert.equal(payslipFor(record, month, { ...worker, leftOn: d(26) }).days[27], '');
// Nothing owed, no leave given: those boxes are left out
const plain = payslipFor({ ...record, advanceDeducted: 0, advanceOwed: 0, finalPay: 5200, leaveDays: 0 }, month, { ...worker, leaveLeft: null });
assert.deepEqual([plain.advance, plain.leave], [null, null]);

assert.deepEqual(readFactory({ name: ' A Mills ', address: '' }), { name: 'A Mills', address: '' });
for (const bad of [null, {}, { name: '', address: '' }, { name: 'x'.repeat(81), address: '' }, { name: 'x', address: 'y'.repeat(161) }, { name: 5, address: '' }]) assert.equal(readFactory(bad), null);
// Links: the company is found from the link, and only an Indian mobile can be sent to
const { companyOf, newToken, whatsappNumber } = require('../dist/modules/payslips/links.js');
assert.equal(companyOf(newToken(42)), 42);
assert.equal(new Set(Array.from({ length: 200 }, () => newToken(1))).size, 200);
for (const bad of [null, {}, '', '42', 'x-' + 'a'.repeat(32), '1-short', `1-${'a'.repeat(33)}`, "1-' OR 1=1 --aaaaaaaaaaaaaaaaaaaaa"]) assert.equal(companyOf(bad), null);
for (const ok of ['9876543210', '+91 98765 43210', '098765-43210', '919876543210']) assert.equal(whatsappNumber(ok), '919876543210', ok);
for (const bad of [null, '', '12345', '1234567890', '98765432101', '+1 415 555 0172']) assert.equal(whatsappNumber(bad), null, String(bad));
console.log('payslip rules: ok');
