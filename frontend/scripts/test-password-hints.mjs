// The hints under a new password say the right thing at each step.
import assert from 'node:assert/strict';
import { passwordHints } from '../src/modules/recovery/hints.ts';

const say = (password, again, current) => passwordHints({ password, again, minLen: 12, current }).map((h) => `${h.state}: ${h.text}`);
assert.deepEqual(say('', ''), ['waiting: At least 12 characters', 'waiting: Both passwords match']);
assert.deepEqual(say('elevenchars', ''), ['waiting: 1 more character needed', 'waiting: Both passwords match']);
assert.deepEqual(say('twelve-chars', 'twel'), ['good: At least 12 characters', 'waiting: Both passwords match'], 'not wrong while still typing');
assert.deepEqual(say('twelve-chars', 'twex')[1], 'bad: The two passwords are not the same');
assert.deepEqual(say('twelve-chars', 'twelve-chars-more')[1], 'bad: The two passwords are not the same');
assert.deepEqual(say('twelve-chars', 'twelve-chars')[1], 'good: Both passwords match');
assert.equal(say('old-password-1', '', 'old-password-1')[1], 'bad: This is your old password');
assert.equal(say('new-password-1', '', 'old-password-1')[1], 'good: Different from your old password');
assert.equal(say('new-password-1', '', '')[1], 'waiting: Different from your old password', 'nothing to compare with yet');
assert.equal(say('', '', '')[1], 'waiting: Different from your old password');
console.log('password hints: ok');
