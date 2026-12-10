/**
 * Regression: a badly encoded cookie from anyone must not throw (it stopped the server).
 * Run: cd backend && npm run build && node scripts/test-session-cookie.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { getRequestToken } = require('../dist/middleware/authMiddleware.js');

const request = (cookie) => ({ headers: { cookie } });
assert.equal(getRequestToken(request('fams_session=%')), null);
assert.equal(getRequestToken(request('a=1; fams_session=%E0%A4%A')), null);
assert.equal(getRequestToken(request('fams_session=abc%2Edef')), 'abc.def');

console.log('session cookie checks passed');
