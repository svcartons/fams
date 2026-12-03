/**
 * Regression: spoofed X-Forwarded-For must not make a public client look local.
 * Run: cd backend && npm run build && node scripts/test-client-ip.mjs
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const express = require('express');
const { configureTrustProxy, getIp, isLanRequest } = require('../dist/utils/helpers.js');

async function probe(trustProxy, forwardedFor) {
  if (trustProxy === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = trustProxy;

  const app = express();
  configureTrustProxy(app);
  app.get('/', (req, res) => res.json({ ip: getIp(req), lan: isLanRequest(req) }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  try {
    const headers = forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {};
    return await (await fetch(`http://127.0.0.1:${server.address().port}/`, { headers })).json();
  } finally {
    server.close();
  }
}

// The test client connects from loopback, standing in for the reverse proxy.
for (const trust of [undefined, '1']) {
  // LAN pairing still works
  assert.deepEqual(await probe(trust, '192.168.1.50'), { ip: '192.168.1.50', lan: true });
  assert.deepEqual(await probe(trust), { ip: '127.0.0.1', lan: true });
  // Public client, honest and spoofing (the proxy appends the real address last)
  assert.deepEqual(await probe(trust, '203.0.113.9'), { ip: '203.0.113.9', lan: false });
  assert.deepEqual(await probe(trust, '192.168.1.5, 203.0.113.9'), { ip: '203.0.113.9', lan: false });
  // Garbage prefix cannot help either
  assert.equal((await probe(trust, 'localhost, 203.0.113.9')).lan, false);
}

// Public address hidden behind a further private proxy is still not LAN
assert.equal((await probe('1', '10.0.0.1, 203.0.113.9, 10.1.1.1')).lan, false);
assert.equal((await probe(undefined, '10.0.0.1, 203.0.113.9, 10.1.1.1')).ip, '203.0.113.9');

// TRUST_PROXY=0 ignores the header for identity
assert.equal((await probe('0', '203.0.113.9')).ip, '127.0.0.1');
assert.equal((await probe('0', '203.0.113.9')).lan, false);

// Trusting every hop would reintroduce the hole
await assert.rejects(probe('true', '192.168.1.5'), /TRUST_PROXY/);

console.log('client IP checks passed');
