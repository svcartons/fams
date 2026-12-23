/** Festival plan dates and answers. Run: cd backend && npm run build && node scripts/test-festival.mjs */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { isAsking, kioskChoices, planDays, readAnswer, readNeeded, readPlan, workingDays } = createRequire(import.meta.url)('../dist/modules/festival/rules.js');

const off = { weeklyOffDays: [0], holidays: ['2027-01-14', '2027-01-15', '2027-01-26'] };
const plan = { askFrom: '2026-12-28', closedFrom: '2027-01-14', closedTo: '2027-01-15' };
const today = '2026-12-28';

// Sundays and holidays are left out
assert.deepEqual(workingDays('2027-01-23', '2027-01-27', off), ['2027-01-23', '2027-01-25', '2027-01-27']);

const good = { name: ' Pongal ', closedFrom: '2027-01-14', closedTo: '2027-01-15', needed: '26' };
assert.deepEqual(readPlan(good, today).value, { ...plan, name: 'Pongal', needed: 26 });
for (const bad of [{ name: '' }, { name: 'x'.repeat(41) }, { closedFrom: today }, { closedFrom: '2027-02-30' }, { closedTo: '2027-01-13' },
  { closedTo: '2027-03-01' }, { askFrom: '2027-01-14' }, { askFrom: 5 }, { needed: 0 }, { needed: '' }, { needed: 1.5 }, { needed: null }]) {
  assert.equal(readPlan({ ...good, ...bad }, today).ok, false, JSON.stringify(bad));
}
assert.equal(readPlan(undefined, today).ok, false);
assert.equal(readNeeded('12'), 12);

assert.deepEqual(['2026-12-27', '2026-12-28', '2027-01-13', '2027-01-14'].map((d) => isAsking(plan, d)), [false, true, true, false]);

// The kiosk offers real working days only, up to the last one before the closure
const pick = kioskChoices(plan, '2027-01-08', off);
assert.deepEqual(pick.lastDays, ['2027-01-08', '2027-01-09', '2027-01-11', '2027-01-12', '2027-01-13']);
assert.equal(pick.backDays[0], '2027-01-16');
assert.ok(!pick.backDays.includes('2027-01-17') && !pick.backDays.includes('2027-01-26'));
// Someone who checks in on a weekly off can still say today is their last day
assert.equal(kioskChoices(plan, '2027-01-10', off).lastDays[0], '2027-01-10');

// The closed days show as closed even when they are also in the holiday list
const days = planDays(plan, today, off);
assert.equal(days[0].date, '2027-01-04');
assert.deepEqual(days.filter((d) => d.closed).map((d) => d.date), ['2027-01-14', '2027-01-15']);
assert.equal(planDays(plan, '2027-01-20', off)[0].date, '2027-01-20');

const read = (body, day = today, before) => readAnswer(body, plan, day, before);
assert.deepEqual(read({ going: false, lastDay: '2027-01-02' }).value, { going: false, lastDay: null, backDay: null });
assert.deepEqual(read({ going: true, lastDay: '2027-01-12', backDay: '2027-01-18' }).value, { going: true, lastDay: '2027-01-12', backDay: '2027-01-18' });
assert.equal(read({ going: true, lastDay: '2027-01-12' }).value.backDay, null);
for (const bad of [{}, { going: 'yes' }, { going: true, lastDay: '2027-01-14' }, { going: true, lastDay: '2026-12-27' }, { going: true, lastDay: 'x' },
  { going: true, lastDay: '2027-01-12', backDay: '2027-01-15' }, { going: true, lastDay: '2027-01-12', backDay: '2027-06-01' }]) {
  assert.equal(read(bad).ok, false, JSON.stringify(bad));
}
// After the festival the owner moves the return day; the last day stays
const before = { going: true, lastDay: '2027-01-12', backDay: '2027-01-18' };
assert.deepEqual(read({ going: true, backDay: '2027-01-25' }, '2027-01-20', before).value, { ...before, backDay: '2027-01-25' });
assert.equal(read({ going: true, backDay: '2027-01-19' }, '2027-01-20', before).ok, false);
// ...or records one for a worker who never answered
assert.equal(read({ going: true, backDay: '2027-01-25' }, '2027-01-20').value.lastDay, '2027-01-13');

console.log('festival plan checks passed');
