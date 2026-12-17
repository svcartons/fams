/**
 * Regression: the session signing secret has no fallback. Without a JWT_SECRET of at least
 * 32 characters, the server must refuse to sign or check any token.
 * Run: cd backend && npm run build && node scripts/test-session-secret.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import jwt from 'jsonwebtoken';

const require = createRequire(import.meta.url);
const { sessionSecret, verifySession } = require('../dist/core/session.js');

const saved = process.env.JWT_SECRET;
const setSecret = (value) => {
  if (value === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = value;
};

try {
  setSecret(undefined);
  assert.throws(() => sessionSecret(), /at least 32 characters/);

  setSecret('short');
  assert.throws(() => sessionSecret(), /at least 32 characters/);

  // Whitespace does not count toward the length
  setSecret(`   ${'x'.repeat(31)}   `);
  assert.throws(() => sessionSecret(), /at least 32 characters/);

  const good = 'a'.repeat(32);
  setSecret(good);
  assert.equal(sessionSecret(), good);

  // A token signed with the old fallback value is not accepted
  const forged = jwt.sign({ id: 'x', role: 'admin' }, 'fams-development-only-secret-change-me');
  assert.throws(() => verifySession(forged));
  assert.equal(verifySession(jwt.sign({ id: 'x', role: 'admin' }, good)).role, 'admin');
} finally {
  setSecret(saved);
}

console.log('session secret checks passed');
