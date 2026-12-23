/**
 * Regression: the kiosk token may only reach kiosk routes.
 * Run: cd backend && npm run build && node scripts/test-terminal-scope.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { isTerminalRouteAllowed, tokensMatch } = require('../dist/middleware/authMiddleware.js');

for (const [method, url] of [
  ['GET', '/api/workers/faces'],
  ['POST', '/api/attendance'],
  ['POST', '/api/attendance/'],
  ['POST', '/api/attendance/bulk-sync'],
  ['POST', '/api/attendance/bulk-sync?x=1'],
  ['POST', '/api/attendance/liveness-failed'],
  ['GET', '/api/festival/question?employeeCode=W1'],
  ['POST', '/api/festival/answer'],
]) assert.equal(isTerminalRouteAllowed(method, url), true, `${method} ${url}`);

for (const [method, url] of [
  ['GET', '/api/workers'],
  ['GET', '/api/workers/T1'],
  ['PUT', '/api/workers/T1'],
  ['PATCH', '/api/workers/T1/face'],
  ['GET', '/api/workers/faces/../T1'],
  ['GET', '/api/attendance'],
  ['GET', '/api/attendance/live'],
  ['GET', '/api/report/salary'],
  ['POST', '/api/report/salary/override'],
  ['GET', '/api/settings/audit-export'],
  ['GET', '/api/dashboard'],
  ['POST', '/api/workers/faces'],
  ['GET', '/api/attendance/bulk-sync'],
  ['GET', '/api/attendance/liveness-failed'],
  ['GET', '/api/review'],
  ['GET', '/api/festival'],
  ['POST', '/api/festival/plan'],
  ['PUT', '/api/festival/plan/x/workers/W1'],
  ['POST', '/api/review/x/accept'],
  ['POST', '/api/terminals/heartbeat'],
  ['GET', '/api/terminals/sync-pack'],
]) assert.equal(isTerminalRouteAllowed(method, url), false, `${method} ${url}`);

assert.equal(tokensMatch('fams-kiosk-abc', 'fams-kiosk-abc'), true);
assert.equal(tokensMatch('fams-kiosk-abc', 'fams-kiosk-abd'), false);
assert.equal(tokensMatch('fams-kiosk-abc', ''), false);
assert.equal(tokensMatch('', ''), false);

console.log('terminal scope checks passed');
