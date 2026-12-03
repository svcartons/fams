/**
 * Regression: which punches are flagged for review, which photos are accepted, and alert limits.
 * Run: cd backend && npm run build && node scripts/test-punch-review.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { reviewReasons, reviewFields, validSnapshot, AlertLimiter } = require('../dist/modules/punches/rules.js');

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

console.log('punch review checks passed');
