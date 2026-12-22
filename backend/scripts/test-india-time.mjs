// The server's own clock is not India's, so these run with it set to UTC.
process.env.TZ = 'UTC';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { indiaClock, indiaClock12, indiaMinutes, trendPeriods, typedTime } = require('../dist/utils/indiaTime.js');

const nine = new Date('2026-12-10T09:00:00+05:30');
assert.equal(indiaClock(nine), '09:00');
assert.equal(indiaClock12(nine), '09:00 AM');
assert.equal(indiaClock(new Date('2026-12-10T00:00:00+05:30')), '00:00');
assert.equal(indiaMinutes(new Date('2026-12-10T23:30:00+05:30')), 23 * 60 + 30);

const days = trendPeriods('day', '2026-03-02');
assert.equal(days.length, 7);
assert.deepEqual(days[6], { label: 'Mar 2', from: '2026-03-02', to: '2026-03-02', days: 1 });
assert.equal(days[0].from, '2026-02-24');

const months = trendPeriods('month', '2026-03-31');
assert.equal(months.length, 12);
assert.deepEqual(months[11], { label: 'Mar 26', from: '2026-03-01', to: '2026-03-31', days: 31 });
assert.deepEqual(months[10], { label: 'Feb 26', from: '2026-02-01', to: '2026-02-28', days: 28 });
assert.equal(months[0].from, '2025-04-01');

const years = trendPeriods('year', '2026-02-10');
assert.equal(years.length, 5);
assert.deepEqual(years[4], { label: '2026', from: '2026-01-01', to: '2026-12-31', days: 41 });
assert.deepEqual(years[0], { label: '2022', from: '2022-01-01', to: '2022-12-31', days: 365 });

// A typed time is the time at the factory: 5 pm must not become 10:30 pm on a server set to UTC
assert.equal(typedTime('2026-12-21T17:00').toISOString(), '2026-12-21T11:30:00.000Z');
assert.equal(typedTime('2026-12-21T00:15:30').toISOString(), '2026-12-20T18:45:30.000Z');
assert.equal(typedTime('2026-12-21T17:00:00+05:30').toISOString(), '2026-12-21T11:30:00.000Z');
assert.equal(typedTime('2026-12-21T11:30:00.000Z').toISOString(), '2026-12-21T11:30:00.000Z');
for (const bad of ['', '2026-12-21', '202612-12-21T17:00', '2026-02-31T10:00', '2026-12-21T25:00', 'nope', null, undefined, 5]) assert.equal(typedTime(bad), null, String(bad));

console.log('India time checks passed');
