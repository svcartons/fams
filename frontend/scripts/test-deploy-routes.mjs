import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminSteps, supervisorSteps } from '../src/app/components/tour/tourSteps.ts';

// "/" is the public welcome page. It sends a signed-in user to /today, so a tour
// step pointing there bounces back and forth forever.
for (const step of [...adminSteps, ...supervisorSteps]) {
  assert.notEqual(step.route, '/', `tour step "${step.id}" must not point at the welcome page`);
}
assert.equal(supervisorSteps.find((s) => s.id === 'kpi-grid').route, '/today');

// Socket.IO requests "/socket.io/?..."; Vercel's "/socket.io/:path*" does not match
// that bare path, so it needs its own rewrite ahead of the page catch-all.
const { rewrites, redirects, headers } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const bare = rewrites.findIndex((r) => r.source === '/socket.io/');
assert.ok(bare >= 0, 'vercel.json needs a rewrite for /socket.io/');
assert.match(rewrites[bare].destination, /^https:\/\/[^/]+\/socket\.io\/$/);
assert.ok(bare < rewrites.findIndex((r) => r.destination === '/index.html'));

// A new visitor is sent to the landing page before the app loads; someone signed in is not.
const home = redirects.find((r) => r.source === '/');
assert.equal(home.destination, '/welcome/');
assert.equal(home.permanent, false, 'a browser must not remember it: the same person may sign in later');
const cookie = readFileSync(new URL('../../backend/src/utils/requestToken.ts', import.meta.url), 'utf8').match(/SESSION_COOKIE = '(.+?)'/)[1];
assert.deepEqual(home.missing, [{ type: 'cookie', key: cookie }]);

// Files kept for a year must have a name that changes with their content, and a missing one must
// not be answered with the app's page, which a browser would then keep under that name for a year.
const kept = headers.filter((h) => h.headers.some((x) => /immutable/.test(x.value))).map((h) => h.source);
assert.deepEqual(kept, ['/assets/(.*)', '/welcome/pilot/assets/(.*)']);
const app = new RegExp(`^${rewrites.find((r) => r.destination === '/index.html').source}$`);
for (const path of ['/login', '/today', '/workers', '/privacy', '/p', '/reset-password', '/confirm-email', '/kiosk', '/assetsx']) assert.ok(app.test(path), `${path} opens the app`);
for (const path of ['/assets/gone-1234.js', '/welcome/pilot/assets/gone-1234.css']) assert.ok(!app.test(path), `${path} must be a 404`);

console.log('deploy route checks passed');
