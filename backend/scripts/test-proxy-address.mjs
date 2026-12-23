/**
 * The visitor's address is taken from Vercel only when Vercel proves itself.
 * Run: cd backend && npm run build && node scripts/test-proxy-address.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const { ORIGIN_HEADER, proxyAddress } = require('../dist/utils/proxyAddress.js');
const { configureTrustProxy, getIp } = require('../dist/utils/helpers.js');

const SECRET = 's'.repeat(64);
delete process.env.TRUST_PROXY;
const app = express();
configureTrustProxy(app);
app.use(proxyAddress);
app.get('/', (req, res) => res.json({ ip: getIp(req), raw: req.ip, kept: ORIGIN_HEADER in req.headers }));
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const ask = async (headers) => (await fetch(`http://127.0.0.1:${server.address().port}/`, { headers })).json();

const VISITOR = '203.0.113.9', VERCEL = '198.51.100.7', FORGED = '192.0.2.66';
const chain = `${VISITOR}, ${VERCEL}`;

process.env.ORIGIN_SECRET = SECRET;
assert.deepEqual(await ask({ [ORIGIN_HEADER]: SECRET, 'x-forwarded-for': chain }), { ip: VISITOR, raw: VISITOR, kept: false });
// However many proxies follow, the visitor stays the visitor
assert.equal((await ask({ [ORIGIN_HEADER]: SECRET, 'x-forwarded-for': `${chain}, 198.51.100.8, 10.0.0.1` })).ip, VISITOR);
assert.equal((await ask({ [ORIGIN_HEADER]: SECRET, 'x-forwarded-for': '2001:db8::7, 198.51.100.7' })).ip, '2001:db8::7');
// Straight to the server, with an address made up in front: the real one is used
assert.equal((await ask({ 'x-forwarded-for': `${FORGED}, ${VISITOR}` })).ip, VISITOR);
assert.deepEqual(await ask({ [ORIGIN_HEADER]: 'guess', 'x-forwarded-for': `${FORGED}, ${VISITOR}` }), { ip: VISITOR, raw: VISITOR, kept: false });
// Something that is not an address is never used as one
assert.equal((await ask({ [ORIGIN_HEADER]: SECRET, 'x-forwarded-for': `nonsense, ${VERCEL}` })).ip, VERCEL);
// Not set, or too short to be a secret: nobody can claim to be Vercel
for (const weak of ['', 'short']) {
  process.env.ORIGIN_SECRET = weak;
  assert.equal((await ask({ [ORIGIN_HEADER]: weak, 'x-forwarded-for': `${FORGED}, ${VISITOR}` })).ip, VISITOR);
}
server.close();

// The website sends that same header with everything it forwards here
const { routes, rewrites } = JSON.parse(readFileSync(new URL('../../frontend/vercel.json', import.meta.url), 'utf8'));
const route = routes.find((r) => r.transforms?.some((t) => t.target.key === ORIGIN_HEADER));
assert.equal(route.continue, true, 'the request must go on to the rewrites');
assert.equal(route.transforms[0].op, 'set', 'set replaces what a visitor sends');
const matches = new RegExp(`^${route.src}$`);
for (const path of ['/api/auth/login', '/api/pilot', '/socket.io/', '/socket.io/x']) assert.ok(matches.test(path), path);
for (const path of ['/', '/login', '/welcome/', '/apiary']) assert.ok(!matches.test(path), path);
assert.ok(rewrites.some((r) => r.source === '/api/:path*'));

console.log('proxy address checks passed');
