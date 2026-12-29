// Bonus and deductions: the owner's rules, to the paisa.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { finalPay, mostForAdvances, readPayItem, totals } = require('../dist/modules/payItems/rules.js');
const { planRecovery } = require('../dist/utils/advances.js');

assert.deepEqual(totals([{ kind: 'bonus', amount: 0.1 }, { kind: 'bonus', amount: 0.2 }, { kind: 'deduction', amount: 5 }]), { bonus: 0.3, deductions: 5 });
assert.equal(finalPay({ net: 1000.1, bonus: 0.2, deductions: 0.3, advanceDeducted: 500 }), 500);

// Advances: never from a bonus, and never pushing the pay below zero
assert.equal(mostForAdvances({ net: 1000, bonus: 5000, deductions: 0 }), 1000);
assert.equal(mostForAdvances({ net: 1000, bonus: 300, deductions: 200 }), 1000, 'the bonus covers the deduction');
assert.equal(mostForAdvances({ net: 1000, bonus: 300, deductions: 700 }), 600);
assert.equal(mostForAdvances({ net: 1000, bonus: 0, deductions: 1500 }), 0);
const owes = [{ id: 'a', date: '2026-12-01', amount: 900, monthlyDeduction: null, repaid: 0, takeFrom: 'salary' }, { id: 'b', date: '2026-12-02', amount: 300, monthlyDeduction: null, repaid: 0, takeFrom: 'ot' }];
const plan = (most) => planRecovery(owes, { salary: 800, ot: 200 }, '2026-12-31', most);
assert.deepEqual(plan().lines, [{ advanceId: 'a', amount: 800 }, { advanceId: 'b', amount: 200 }], 'unchanged without a cap');
assert.deepEqual(plan(900), { lines: [{ advanceId: 'a', amount: 800 }, { advanceId: 'b', amount: 100 }], deducted: 900, owed: 300 });
assert.deepEqual(plan(0), { lines: [], deducted: 0, owed: 1200 }, 'nothing is lost, only later');

const good = { id: '3f2b8c1e-1111-4222-8333-444455556666', employeeCode: 'W1', month: '2026-12', kind: 'bonus', amount: 1000.005, reason: '  Diwali   gift ' };
assert.deepEqual(readPayItem(good, '2026-12').value, { ...good, amount: 1000.01, reason: 'Diwali gift' });
for (const [key, values] of Object.entries({
  id: [undefined, 'x', 5], employeeCode: ['', null], month: ['2026-13', '2027-01', ''], kind: ['gift', undefined],
  amount: [0, -5, '100', NaN, Infinity, 0.001, 1_000_001], reason: ['', '   ', undefined, 'x'.repeat(41)],
})) for (const value of values) assert.equal(readPayItem({ ...good, [key]: value }, '2026-12').ok, false, `${key} ${String(value)}`);
console.log('bonus and deduction rules: ok');
