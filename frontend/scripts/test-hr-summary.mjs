import assert from 'node:assert/strict';
import { HR_SUMMARY_HEADERS, hrSummaryRows } from '../src/app/utils/hrSummary.ts';

const records = [
  { employeeCode: 'W-1', name: 'Asha', department: 'Packing', daysPresent: 20, incompleteDays: 1, totalRegularHours: 160, overtimeHours: 6.5, isActive: true },
  { employeeCode: 'W-2', name: 'Ravi', department: 'Cutting', daysPresent: 27, incompleteDays: 0, totalRegularHours: 216, overtimeHours: 0, isActive: true },
  { employeeCode: 'W-3', name: 'Old', department: 'Cutting', daysPresent: 0, incompleteDays: 0, totalRegularHours: 0, overtimeHours: 0, isActive: false },
];
const rows = hrSummaryRows(records, { from: '2026-12-01', to: '2026-12-31', workingDays: 26 });

assert.deepEqual(HR_SUMMARY_HEADERS, [
  'Employee Code', 'Employee Name', 'Department', 'Period From', 'Period To',
  'Working Days', 'Days Present', 'Days Absent', 'Incomplete Days', 'Normal Hours', 'Overtime Hours', 'Leave Days',
]);
assert.equal(rows.length, 2); // a worker who left and did not work this month is left out
assert.deepEqual(rows[0], ['W-1', 'Asha', 'Packing', '2026-12-01', '2026-12-31', 26, 20, 6, 1, 160, 6.5, 0]);
// Leave is not absence; a half day beside half a day's work was already counted as present
assert.deepEqual(hrSummaryRows([{ ...records[0], leaveDays: 2.5, daysOnLeave: 2 }], { from: '2026-12-01', to: '2026-12-31', workingDays: 26 })[0].slice(7), [4, 1, 160, 6.5, 2.5]);
// Working on weekly offs can make present exceed working days; absent never goes below zero
assert.deepEqual(rows[1].slice(5, 8), [26, 27, 0]);

// A worker who left mid-month but worked is kept
const left = hrSummaryRows([{ ...records[2], daysPresent: 3, totalRegularHours: 24 }], { from: '2026-12-01', to: '2026-12-31', workingDays: 26 });
assert.equal(left.length, 1);

console.log('hr summary: ok');
