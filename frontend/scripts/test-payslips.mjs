// What a payslip says: money, words, dates, in both languages.
import assert from 'node:assert/strict';
import { clock, inWords, lastMonth, money, period, SHARED_WORDS, shareMessage, weekdayOf, WORDS } from '../src/modules/payslips/text.ts';

assert.deepEqual([money(18520), money(1250000), money(459.38), money(0), money(700.5)], ['₹18,520', '₹12,50,000', '₹459.38', '₹0', '₹700.50']);
const en = (n) => inWords(n, 'en');
const hi = (n) => inWords(n, 'hi');
assert.equal(en(18520), 'Eighteen thousand five hundred and twenty rupees');
assert.equal(en(1), 'One rupee');
assert.equal(en(100), 'One hundred rupees');
assert.equal(en(1005), 'One thousand and five rupees');
assert.equal(en(125021), 'One lakh twenty-five thousand and twenty-one rupees');
assert.equal(en(20000000), 'Two crore rupees');
assert.equal(en(459.38), 'Four hundred and fifty-nine rupees and thirty-eight paise');
assert.equal(en(0), 'Zero rupees');
assert.equal(hi(18520), 'अठारह हज़ार पाँच सौ बीस रुपये');
assert.equal(hi(125021.5), 'एक लाख पच्चीस हज़ार इक्कीस रुपये और पचास पैसे');
assert.equal(new Set(Array.from({ length: 100 }, (_, n) => hi(n))).size, 100, 'a hundred different Hindi numbers');
for (let n = 0; n < 200000; n += 37) for (const l of ['en', 'hi']) assert.ok(!/undefined| {2}/.test(inWords(n, l)), `${n} ${l}`);

assert.equal(period('2027-02', 'en'), '1 to 28 February 2027');
assert.equal(period('2028-02', 'hi'), '1 से 29 फ़रवरी 2028');
assert.deepEqual([clock('09:00'), clock('17:30'), clock('00:05'), clock('12:00')], ['9:00 am', '5:30 pm', '12:05 am', '12:00 pm']);
assert.equal(weekdayOf('2027-01', 1), 5);
assert.equal(lastMonth(new Date('2026-12-31T19:00:00Z')), '2026-12', 'already January in India');

const shape = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.length : typeof v === 'object' ? shape(v) : typeof v]));
assert.deepEqual(shape(WORDS.hi), shape(WORDS.en), 'both languages say everything');
for (const l of ['en', 'hi']) assert.equal(new Set(Object.values(WORDS[l].marks).map((m) => m[0])).size, 9, 'no letter means two things');
assert.deepEqual(shape(SHARED_WORDS.hi), shape(SHARED_WORDS.en));
for (const l of ['en', 'hi']) {
  const text = shareMessage('Anand', '2027-01', 'A Mills', 'https://x/p#1-abc.en', l);
  assert.ok(text.includes('https://x/p#1-abc.en') && text.includes('2027') && !/[₹]|rupee|रुपय/.test(text), 'the message never says how much');
}
console.log('payslip words: ok');
