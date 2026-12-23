import assert from 'node:assert/strict';
import { count, daysLate, expected, isLate, isShort } from '../src/modules/festival/plan.ts';
import { FESTIVAL_TEXT, festivalDate } from '../src/modules/kiosk/festivalText.ts';

const plan = { id: 'p', name: 'Pongal', askFrom: '2026-12-28', closedFrom: '2027-01-14', closedTo: '2027-01-15', needed: 2 };
const w = (answer, returned = false) => ({ answer, returned });
const away = { going: true, lastDay: '2027-01-12', backDay: '2027-01-18' };
const before = '2026-12-28';
const on = (x, date, today = before) => expected(x, date, today, plan);

assert.deepEqual(['2027-01-12', '2027-01-13', '2027-01-16', '2027-01-18'].map((d) => on(w(away), d)), ['yes', 'no', 'no', 'yes']);
assert.equal(on(w({ ...away, backDay: null }), '2027-01-29'), 'no', 'not counted without a return day');
assert.equal(on(w({ going: false, lastDay: null, backDay: null }), '2027-01-13'), 'yes');
assert.equal(on(w(null), '2027-01-13'), 'maybe');
assert.deepEqual(count([w(away), w(null), w({ going: false })], '2027-01-13', before, plan), { yes: 1, maybe: 1, no: 1 });

assert.deepEqual([isShort({ yes: 1, maybe: 1, no: 1 }, 2), isShort({ yes: 1, maybe: 0, no: 2 }, 2)], [false, true], 'not short while the unanswered could still come');

// Afterwards: back early, late, due today, new date, never answered
assert.equal(on(w(away, true), '2027-01-16', '2027-01-16'), 'yes');
assert.equal(on(w(away), '2027-01-25', '2027-01-20'), 'no', 'a late worker is not counted on');
assert.equal(on(w({ ...away, backDay: '2027-01-22' }), '2027-01-22', '2027-01-20'), 'yes');
assert.equal(on(w(null, true), '2027-01-20', '2027-01-20'), 'yes');
const late = (x, today) => isLate(x, today, plan);
assert.deepEqual([late(w(away), '2027-01-18'), late(w(away), '2027-01-19'), late(w(away, true), '2027-01-19')], [false, true, false]);
assert.deepEqual([late(w({ ...away, backDay: null }), '2027-01-15'), late(w({ ...away, backDay: null }), '2027-01-16')], [false, true]);
assert.equal(late(w(null), '2027-01-20'), false);
assert.equal(daysLate('2027-01-18', '2027-01-20'), 2);

// Every language says everything, and dates read in it
for (const [lang, t] of Object.entries(FESTIVAL_TEXT)) {
  assert.deepEqual(Object.keys(t), Object.keys(FESTIVAL_TEXT.en), lang);
  assert.ok(Object.values(t).every((s) => s.trim()), lang);
  assert.equal(festivalDate('2027-01-13', t.locale).day, 13);
}
assert.equal(festivalDate('2027-01-13', 'kn-IN').month, 'ಜನವರಿ');
console.log('festival screen checks passed');
