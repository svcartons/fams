// Reset and confirmation links: what they hold, and what is refused.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
process.env.JWT_SECRET = 'recovery-test-secret-recovery-test-secret';
delete process.env.APP_URL;
const jwt = require('jsonwebtoken');
const { appUrl, companyOfLink, newEmailToken, newResetToken, readEmail, readEmailToken } = require('../dist/modules/recovery/links.js');

assert.equal(appUrl(), 'https://fams-azure.vercel.app');
process.env.APP_URL = 'https://fams.example/ ';
assert.equal(appUrl(), 'https://fams.example');

assert.equal(companyOfLink(newResetToken(7)), 7);
assert.equal(new Set(Array.from({ length: 200 }, () => newResetToken(1))).size, 200);
const claims = { id: 'u1', email: 'a@b.co', company: 7, sv: 3 };
const token = newEmailToken(claims);
assert.equal(companyOfLink(token), 7);
assert.equal(readEmailToken(token).email, 'a@b.co');
// A session is not an email link, and the reverse
const session = jwt.sign({ ...claims, role: 'admin' }, process.env.JWT_SECRET);
assert.equal(readEmailToken(session), null);
assert.throws(() => jwt.verify(token, process.env.JWT_SECRET));
for (const bad of [null, {}, '', '7', 'x'.repeat(3000), `${token}x`, jwt.sign(claims, '', { algorithm: 'none' })]) assert.equal(companyOfLink(bad), null);

assert.equal(readEmail(' Boss@Mill.IN '), 'boss@mill.in');
for (const bad of [null, '', 'a', 'a@b', 'a@b.c', 'a b@c.co', 'a@b.co,x@y.co', 'a@b.co\nBcc: x@y.co', '<a@b.co>', `${'x'.repeat(250)}@b.co`]) assert.equal(readEmail(bad), null, String(bad).slice(0, 20));
console.log('recovery links: ok');
