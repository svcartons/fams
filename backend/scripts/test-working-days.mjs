/**
 * Working days in a pay period: weekly offs and holidays are not working days, and days after today do not count yet.
 * Run: cd backend && npm run build && node scripts/test-working-days.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { countWorkingDays } = require('../dist/utils/workingDays.js');

// December 2026: 31 days, 4 Sundays (6, 13, 20, 27)
assert.equal(countWorkingDays('2026-12-01', '2026-12-31', [0], [], '2027-01-05'), 27);
// Saturday and Sunday off: 23 working days
assert.equal(countWorkingDays('2026-12-01', '2026-12-31', [0, 6], [], '2027-01-05'), 23);
// A holiday on a working day takes one off; on a Sunday it changes nothing
assert.equal(countWorkingDays('2026-12-01', '2026-12-31', [0], ['2026-12-25', '2026-12-27'], '2027-01-05'), 26);
// The month in progress counts only up to today
assert.equal(countWorkingDays('2026-12-01', '2026-12-31', [0], [], '2026-12-18'), 16);
// No weekly off
assert.equal(countWorkingDays('2026-12-01', '2026-12-07', [], [], '2026-12-31'), 7);
// A period that has not started, or is backwards
assert.equal(countWorkingDays('2027-01-01', '2027-01-31', [0], [], '2026-12-18'), 0);
assert.equal(countWorkingDays('2026-12-10', '2026-12-01', [0], [], '2026-12-31'), 0);

console.log('working days checks passed');
