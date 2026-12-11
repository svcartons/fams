import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { planRecovery } = createRequire(import.meta.url)('../dist/utils/advances.js');
const adv = (id, date, amount, monthlyDeduction = null, repaid = 0) => ({ id, date, amount, monthlyDeduction, repaid });
const end = '2026-12-31';

// One instalment
assert.deepEqual(planRecovery([adv('a', '2026-12-05', 5000, 2000)], 12000, end), {
  lines: [{ advanceId: 'a', amount: 2000 }], deducted: 2000, owed: 3000,
});
// No monthly amount: all of it
assert.equal(planRecovery([adv('a', '2026-12-05', 5000)], 12000, end).deducted, 5000);
// Last instalment is only what is left
assert.equal(planRecovery([adv('a', '2026-10-05', 5000, 2000, 4000)], 12000, end).deducted, 1000);
// Never more than the salary; the rest is still owed
assert.deepEqual(planRecovery([adv('a', '2026-12-05', 5000)], 1500.5, end), {
  lines: [{ advanceId: 'a', amount: 1500.5 }], deducted: 1500.5, owed: 3499.5,
});
// Oldest first, whatever order they arrive in
assert.deepEqual(
  planRecovery([adv('new', '2026-12-10', 1000), adv('old', '2026-11-01', 1000)], 1200, end).lines,
  [{ advanceId: 'old', amount: 1000 }, { advanceId: 'new', amount: 200 }],
);
// An advance given after the month does not count in it
assert.deepEqual(planRecovery([adv('a', '2027-01-01', 5000)], 12000, end), { lines: [], deducted: 0, owed: 0 });
// Nothing earned, nothing taken
assert.deepEqual(planRecovery([adv('a', '2026-12-05', 500)], 0, end), { lines: [], deducted: 0, owed: 500 });
// Paise do not drift
assert.equal(planRecovery([adv('a', '2026-12-01', 0.3, 0.1, 0.2)], 100, end).owed, 0);
console.log('advance recovery checks passed');
