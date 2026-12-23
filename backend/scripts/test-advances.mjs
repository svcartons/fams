import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { planRecovery: plan, totalCut } = createRequire(import.meta.url)('../dist/utils/advances.js');
// Most cases have no overtime
const planRecovery = (advances, salary, end) => plan(advances, { salary, ot: 0 }, end);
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

// Overtime and normal salary are separate pots
const fromOt = (...args) => ({ ...adv(...args), takeFrom: 'ot' });
assert.deepEqual(plan([fromOt('a', '2026-12-01', 5000, 2000)], { salary: 12000, ot: 700 }, end), {
  lines: [{ advanceId: 'a', amount: 700 }], deducted: 700, owed: 4300,
});
assert.equal(plan([fromOt('a', '2026-12-01', 500)], { salary: 12000, ot: 0 }, end).deducted, 0);
assert.deepEqual(
  plan([adv('s', '2026-12-01', 1000), fromOt('o', '2026-12-02', 1000)], { salary: 800, ot: 300 }, end).lines,
  [{ advanceId: 's', amount: 800 }, { advanceId: 'o', amount: 300 }],
);

// The total a worker is shown is what salary takes the next month, when the pay is enough
for (const list of [
  [adv('a', '2026-12-01', 2000, 500), adv('b', '2026-12-23', 5000, 1000)],
  [adv('a', '2026-12-01', 2000, 500, 1800), adv('b', '2026-12-23', 3000), fromOt('c', '2026-12-24', 900)],
]) {
  const cut = totalCut(list.map((a) => ({ monthlyDeduction: a.monthlyDeduction, owed: a.amount - a.repaid })));
  assert.equal(cut.monthly + cut.once, plan(list, { salary: 50000, ot: 50000 }, end).deducted);
}
assert.equal(totalCut([{ monthlyDeduction: 500, owed: 2000 }, { monthlyDeduction: 500, owed: 0 }]), null);
console.log('advance recovery checks passed');
