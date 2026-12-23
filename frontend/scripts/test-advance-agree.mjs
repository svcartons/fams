import assert from 'node:assert/strict';
import { AGREE_TEXT, agreeRows, totalOwed } from '../src/modules/advances/agree.ts';

const a = { employeeCode: 'W1', date: '2026-12-23', amount: 5000, monthlyDeduction: 1000, takeFrom: 'salary', owed: 5000 };
assert.equal(totalOwed([a, { employeeCode: 'W1', owed: 2000.1 }, { employeeCode: 'W1', owed: 0.2 }, { employeeCode: 'W2', owed: 900 }], 'W1'), 7000.3);
assert.deepEqual(agreeRows(a, 107000, AGREE_TEXT.en, '₹'), [
  { label: 'Advance, 23 December', value: '₹5,000' },
  { label: 'Cut from salary', value: '₹1,000 every month' },
  { label: 'Total left to repay', value: '₹1,07,000' },
]);
const once = agreeRows({ ...a, monthlyDeduction: null, takeFrom: 'ot' }, 5000, AGREE_TEXT.en, '₹')[1];
assert.deepEqual(once, { label: 'Cut from overtime pay', value: 'All at once' });

for (const [lang, t] of Object.entries(AGREE_TEXT)) {
  assert.deepEqual(Object.keys(t), Object.keys(AGREE_TEXT.en), lang);
  assert.ok(Object.values(t).every((s) => s.trim()), lang);
  assert.ok(agreeRows(a, 7000, t, '₹')[1].value.includes('₹1,000'), `${lang} shows the monthly amount`);
}
console.log('advance agreement screen checks passed');
