import assert from 'node:assert/strict';
import { AGREE_TEXT, agreeRows, cutText, totalCut, totalOwed } from '../src/modules/advances/agree.ts';

const a = { employeeCode: 'W1', date: '2026-12-23', amount: 5000, monthlyDeduction: 1000, takeFrom: 'salary', owed: 5000 };
assert.equal(totalOwed([a, { employeeCode: 'W1', owed: 2000.1 }, { employeeCode: 'W1', owed: 0.2 }, { employeeCode: 'W2', owed: 900 }], 'W1'), 7000.3);
assert.deepEqual(agreeRows(a, 107000, null, AGREE_TEXT.en, '₹'), [
  { label: 'Advance, 23 December', value: '₹5,000' },
  { label: 'Cut from salary', value: '₹1,000 every month' },
  { label: 'Total left to repay', value: '₹1,07,000' },
]);
const once = agreeRows({ ...a, monthlyDeduction: null, takeFrom: 'ot' }, 5000, null, AGREE_TEXT.en, '₹')[1];
assert.deepEqual(once, { label: 'Cut from overtime pay', value: 'All at once' });

// More than one advance: what they take back together
const old = { ...a, monthlyDeduction: 500, owed: 2000 };
assert.equal(totalCut([a, { ...a, employeeCode: 'W2' }, { ...old, owed: 0 }], 'W1'), null, 'one open advance says it itself');
assert.deepEqual(totalCut([a, old], 'W1'), { monthly: 1500, once: 0 });
assert.deepEqual(totalCut([a, { ...old, owed: 200.5 }, { ...a, monthlyDeduction: null, owed: 3000 }], 'W1'), { monthly: 1200.5, once: 3000 }, 'never more than is owed');
assert.deepEqual(agreeRows(a, 7000, { monthly: 1500, once: 0 }, AGREE_TEXT.en, '₹')[2], { label: 'Total cut, all advances', value: '₹1,500 every month' });
assert.equal(cutText({ monthly: 1000, once: 3000 }, AGREE_TEXT.en, '₹'), '₹1,000 every month + ₹3,000 all at once');
assert.equal(cutText({ monthly: 0, once: 5000 }, AGREE_TEXT.en, '₹'), '₹5,000 all at once');

for (const [lang, t] of Object.entries(AGREE_TEXT)) {
  assert.deepEqual(Object.keys(t), Object.keys(AGREE_TEXT.en), lang);
  assert.ok(Object.values(t).every((s) => s.trim()), lang);
  assert.ok(agreeRows(a, 7000, null, t, '₹')[1].value.includes('₹1,000'), `${lang} shows the monthly amount`);
}
console.log('advance agreement screen checks passed');
