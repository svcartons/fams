/**
 * A session stops working once its user signs out, changes password or role, or is removed.
 * Run: cd backend && npm run build && node scripts/test-session-version.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const prisma = require('../dist/db.js').default;
const { sessionIsCurrent } = require('../dist/middleware/authMiddleware.js');

const users = { u1: 0, u2: 3 };
prisma.user.findUnique = async ({ where }) =>
  where.id in users ? { sessionVersion: users[where.id] } : null;

assert.equal(await sessionIsCurrent({ id: 'u1' }), true, 'old session without a number counts as 0');
assert.equal(await sessionIsCurrent({ id: 'u1', sv: 0 }), true);
assert.equal(await sessionIsCurrent({ id: 'u2', sv: 3 }), true);
assert.equal(await sessionIsCurrent({ id: 'u2', sv: 2 }), false, 'session from before sign-out');
assert.equal(await sessionIsCurrent({ id: 'u2' }), false, 'old session after a sign-out');
assert.equal(await sessionIsCurrent({ id: 'gone', sv: 0 }), false, 'removed user');
assert.equal(await sessionIsCurrent({ sv: 0 }), false, 'no user id');

console.log('session version checks passed');
process.exit(0);
