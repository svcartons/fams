/**
 * Regression: which punches are flagged for review, which photos are accepted, and alert limits.
 * Run: cd backend && npm run build && node scripts/test-punch-review.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { reviewReasons, reviewFields, validSnapshot, AlertLimiter, mergeReview, oldPunchFlags, withoutReason, checkoutProblem } = require('../dist/modules/punches/rules.js');

assert.deepEqual(reviewReasons({}), []);
assert.deepEqual(reviewReasons({ livenessAttempts: 1 }), []);
assert.deepEqual(reviewReasons({ livenessAttempts: 2 }), ['retried']);
assert.deepEqual(reviewReasons({ matchDistance: 0.52, threshold: 0.55 }), ['borderline']);
assert.deepEqual(reviewReasons({ matchDistance: 0.49, threshold: 0.55 }), []);
// uses sent threshold
assert.deepEqual(reviewReasons({ matchDistance: 0.42, threshold: 0.45 }), ['borderline']);
assert.deepEqual(reviewReasons({ livenessEnabled: false }), []);

// What gets stored on the event, from an untrusted request body
assert.deepEqual(reviewFields({}), { reviewStatus: 'none', reviewReasons: null, livenessAttempts: null });
assert.deepEqual(reviewFields({ livenessAttempts: 3, matchDistance: 0.54, threshold: 0.55 }), {
  reviewStatus: 'pending', reviewReasons: 'retried,borderline', livenessAttempts: 3,
});
assert.deepEqual(reviewFields({ livenessEnabled: false }), { reviewStatus: 'none', reviewReasons: 'liveness_off', livenessAttempts: null });
assert.deepEqual(reviewFields({ livenessEnabled: false, matchDistance: 0.54, threshold: 0.55 }), {
  reviewStatus: 'pending', reviewReasons: 'borderline,liveness_off', livenessAttempts: null,
});
assert.deepEqual(reviewFields({ livenessAttempts: 'lots', matchDistance: {}, threshold: 'x' }), {
  reviewStatus: 'none', reviewReasons: null, livenessAttempts: null,
});
assert.equal(reviewFields({ livenessAttempts: 1e12 }).livenessAttempts, null);

const jpeg = 'data:image/jpeg;base64,abc';
assert.equal(validSnapshot(jpeg), jpeg);
assert.equal(validSnapshot('data:image/png;base64,x'), null);
assert.equal(validSnapshot('data:image/jpeg;base64,' + 'a'.repeat(200_000)), null);
assert.equal(validSnapshot(undefined), null);
assert.equal(validSnapshot(42), null);

const MIN = 60_000;
const limiter = new AlertLimiter();
assert.equal(limiter.allow('W1', 0), true);
assert.equal(limiter.allow('W1', 9 * MIN), false);
assert.equal(limiter.allow('W2', 9 * MIN), true);
assert.equal(limiter.allow('W1', 10 * MIN), true);

assert.deepEqual(mergeReview({}, []), { reviewStatus: 'none', reviewReasons: null, livenessAttempts: null });
assert.deepEqual(mergeReview(reviewFields({ livenessAttempts: 2 }), ['long_shift']), { reviewStatus: 'pending', reviewReasons: 'retried,long_shift', livenessAttempts: 2 });
assert.deepEqual(mergeReview(reviewFields({ livenessEnabled: false }), []), { reviewStatus: 'none', reviewReasons: 'liveness_off', livenessAttempts: null });
const now = new Date('2026-12-03T12:00:00Z');
const hoursAgo = (n) => new Date(now.getTime() - n * 3600000);
assert.deepEqual(oldPunchFlags(hoursAgo(0.9), now, false), []);
assert.deepEqual(oldPunchFlags(hoursAgo(1.1), now, false), ['old_time']);
assert.deepEqual(oldPunchFlags(hoursAgo(71), now, true), []);
assert.deepEqual(oldPunchFlags(hoursAgo(73), now, true), ['old_time']);

assert.deepEqual(withoutReason('no_checkout', 'no_checkout'), { reviewReasons: null, reviewStatus: 'accepted' });
assert.deepEqual(withoutReason('retried,no_checkout', 'no_checkout'), { reviewReasons: 'retried', reviewStatus: 'pending' });
assert.deepEqual(withoutReason('liveness_off,no_checkout', 'no_checkout'), { reviewReasons: 'liveness_off', reviewStatus: 'accepted' });

// A check-out added from the review card
{
  const at = (s) => new Date(`2026-12-0${s}+05:30`);
  const problem = (when) => checkoutProblem(at('2T20:00:00'), at('3T17:00:00'), when, at('5T12:00:00'));
  assert.equal(problem(at('3T05:00:00')), null);
  assert.equal(problem(at('3T17:00:00')), null);
  assert.match(problem(at('2T20:00:00')), /after the check-in/);
  assert.match(problem(at('3T17:01:00')), /too late/);
  assert.match(problem(new Date('nonsense')), /valid time/);
  assert.match(checkoutProblem(at('2T09:00:00'), at('3T06:00:00'), at('2T18:00:00'), at('2T17:00:00')), /future/);
}

console.log('punch review checks passed');
