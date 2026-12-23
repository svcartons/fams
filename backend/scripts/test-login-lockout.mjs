/**
 * Regression: sign-in lockout counts per address and per account.
 * Run: cd backend && npm run build && node scripts/test-login-lockout.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { guessDelayMs, LoginLockout } = require('../dist/utils/loginLockout.js');

const MIN = 60_000;
const t0 = 1_000_000;
const keys = LoginLockout.keysFor;

// Rotating addresses against one account still locks the account
let l = new LoginLockout();
for (let i = 1; i <= 5; i++) l.recordFailure(keys(`203.0.113.${i}`, 'Admin'), 5, 15 * MIN, t0);
assert.equal(l.lockedForMs(keys('198.51.100.7', 'admin'), t0), 15 * MIN, 'username match ignores case');
assert.equal(l.lockedForMs(keys('198.51.100.7', 'someone-else'), t0), 0);

// Rotating usernames from one address still locks the address
l = new LoginLockout();
for (let i = 1; i <= 5; i++) l.recordFailure(keys('203.0.113.9', `user${i}`), 5, 15 * MIN, t0);
assert.ok(l.lockedForMs(keys('203.0.113.9', 'new-user'), t0) > 0);

// Lock expires, and the count starts again rather than relocking at once
assert.equal(l.lockedForMs(keys('203.0.113.9', 'x'), t0 + 15 * MIN), 0);
assert.equal(l.recordFailure(keys('203.0.113.9', 'x'), 5, 15 * MIN, t0 + 15 * MIN), 1);

// Success clears both counters
l = new LoginLockout();
for (let i = 0; i < 4; i++) l.recordFailure(keys('10.0.0.1', 'admin'), 5, 15 * MIN, t0);
l.clear(keys('10.0.0.1', 'admin'));
assert.equal(l.recordFailure(keys('10.0.0.1', 'admin'), 5, 15 * MIN, t0), 1);

// Missing username only counts the address
assert.deepEqual(keys('10.0.0.1', undefined), ['ip:10.0.0.1']);

// Prune keeps active locks
l = new LoginLockout();
for (let i = 0; i < 5; i++) l.recordFailure(keys('10.0.0.2', 'a'), 5, 15 * MIN, t0);
l.recordFailure(keys('10.0.0.3', 'b'), 5, 15 * MIN, t0);
l.prune(t0 + MIN);
assert.ok(l.lockedForMs(keys('10.0.0.2', 'a'), t0 + MIN) > 0);
assert.equal(l.recordFailure(keys('10.0.0.3', 'b'), 5, 15 * MIN, t0 + MIN), 1);

// Guesses still being checked count too, for the account but not for a shared address
l = new LoginLockout();
const g = keys('10.0.0.4', 'admin');
for (let i = 0; i < 4; i++) l.recordFailure(g, 5, 15 * MIN, t0);
assert.equal(l.start(g, 5, t0), true);
assert.equal(l.start(g, 5, t0), false, 'the fifth guess is still being checked');
assert.equal(l.start(keys('10.0.0.4', 'someone'), 5, t0), true, 'a colleague at the same address');
l.finish(g);
assert.equal(l.start(g, 5, t0), true, 'finished without failing: the place is free again');
l.recordFailure(g, 5, 15 * MIN, t0);
l.finish(g);
assert.equal(l.start(g, 5, t0), false, 'locked');
assert.equal(l.start(g, 5, t0 + 15 * MIN), true, 'lock ran out');

assert.deepEqual([1, 2, 3, 4, 5, 50].map(guessDelayMs), [500, 1000, 2000, 4000, 5000, 5000]);

console.log('login lockout checks passed');
