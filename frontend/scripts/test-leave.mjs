import assert from 'node:assert/strict';
import { isClosed, leaveLabel, leaveRun, monthCells, previewText, shiftMonth } from '../src/modules/leave/calendar.ts';

// January 2027 begins on a Friday; February 2027 on a Monday
assert.equal(monthCells('2027-01').filter((d) => !d).length, 4);
assert.equal(monthCells('2027-01').length, 35);
assert.equal(monthCells('2027-02')[0], '2027-02-01');
assert.equal(monthCells('2028-02').length - monthCells('2028-02').filter((d) => !d).length, 29);
assert.deepEqual([shiftMonth('2027-01', -1), shiftMonth('2026-12', 1)], ['2026-12', '2027-01']);

const closed = [{ from: '2026-12-01', to: '2026-12-31' }];
assert.deepEqual(['2026-11-30', '2026-12-01', '2026-12-31', '2027-01-01'].map((d) => isClosed(d, closed)), [false, true, true, false]);

// Friday to Tuesday with Sunday off and Republic Day paid is one stretch; Thursday is another worker's
const day = (date, employeeCode = 'W1') => ({ id: date + employeeCode, date, employeeCode, size: 1, paid: 1 });
const leave = ['2027-01-22', '2027-01-23', '2027-01-25', '2027-01-27', '2027-01-29'].map((d) => day(d)).concat(day('2027-01-28', 'W2'));
const data = { leave, weeklyOffDays: [0], holidays: [{ date: '2027-01-26', name: 'Republic Day', paid: true }] };
assert.deepEqual(leaveRun(leave[2], data).map((l) => l.date), ['2027-01-22', '2027-01-23', '2027-01-25', '2027-01-27']);
assert.deepEqual(leaveRun(leave[4], data).map((l) => l.date), ['2027-01-29']);
// Every day a weekly off must not loop forever
assert.equal(leaveRun(leave[0], { ...data, weeklyOffDays: [0, 1, 2, 3, 4, 5, 6] }).length, 5);

assert.deepEqual([[1, 1], [1, 0.5], [1, 0], [0.5, 0.5], [0.5, 0]].map(([size, paid]) => leaveLabel({ size, paid })), ['Full day, paid', 'Full day, half paid', 'Full day, unpaid', 'Half day, paid', 'Half day, unpaid']);

const p = { days: 5, paid: 3, unpaid: 2, left: 0, skipped: [{ date: '2027-01-24', why: 'weekly-off' }] };
assert.equal(previewText(p, true), '3 days paid and 2 days unpaid. There is not enough paid leave left for the rest. 1 day not counted: weekly off or paid holiday. 0 days of paid leave left after this.');
assert.equal(previewText({ ...p, days: 1, paid: 0, unpaid: 1, skipped: [] }, false), '1 day of unpaid leave.');
assert.equal(previewText({ ...p, days: 1, paid: 0, unpaid: 1, skipped: [] }, true), '1 day of unpaid leave. This worker has no paid leave left this year.');
console.log('leave screen: ok');
