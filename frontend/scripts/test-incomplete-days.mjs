/**
 * Which worker-days the salary page names as incomplete.
 * Run: cd frontend && node scripts/test-incomplete-days.mjs
 */
import assert from 'node:assert/strict';
import { incompleteDays } from '../src/modules/review/incompleteDays.ts';

const day = (date, status) => ({ date, status });
const records = [
  { name: 'Ravi', employeeCode: 'W1', dailyBreakdown: [day('2026-12-03', 'incomplete'), day('2026-12-04', 'complete')] },
  { name: 'Asha', employeeCode: 'W2', dailyBreakdown: [day('2026-12-10', 'incomplete'), day('2026-12-02', 'incomplete')] },
];

assert.deepEqual(incompleteDays(records, '2026-12-10'), [
  { name: 'Asha', employeeCode: 'W2', date: '2026-12-02', today: false },
  { name: 'Ravi', employeeCode: 'W1', date: '2026-12-03', today: false },
  { name: 'Asha', employeeCode: 'W2', date: '2026-12-10', today: true },
]);
assert.deepEqual(incompleteDays([], '2026-12-10'), []);

console.log('incomplete day checks passed');
