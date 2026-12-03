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
const { rewrites } = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const bare = rewrites.findIndex((r) => r.source === '/socket.io/');
assert.ok(bare >= 0, 'vercel.json needs a rewrite for /socket.io/');
assert.match(rewrites[bare].destination, /^https:\/\/[^/]+\/socket\.io\/$/);
assert.ok(bare < rewrites.findIndex((r) => r.destination === '/index.html'));

console.log('deploy route checks passed');
