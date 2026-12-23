import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { networkAllowed, networkOf, networksProblem } = createRequire(import.meta.url)('../dist/utils/networks.js');

const list = '203.0.113.7\n198.51.100.0/24, 2401:db8:1:2::/64';
for (const ip of ['203.0.113.7', '198.51.100.200', '2401:db8:1:2:aaaa::9']) assert.ok(networkAllowed(ip, list), ip);
for (const ip of ['203.0.113.8', '198.51.101.1', '2401:db8:1:3::9', '192.168.1.5', 'System', '']) assert.ok(!networkAllowed(ip, list), ip);
assert.ok(!networkAllowed('203.0.113.7', ''), 'an empty list allows nobody');

assert.equal(networksProblem(list), null);
assert.match(networksProblem(' \n'), /at least one/);
for (const bad of ['factory', '203.0.113.7/33', '0.0.0.0/0', '::/0', '203.0.113.7/', '203.0.113.7/24/1', '203.0.113']) assert.match(networksProblem(bad), /not a network address/, bad);

assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
assert.equal(networkOf('2401:db8:1:2:aaaa:bbbb:cccc:dddd'), '2401:db8:1:2::/64');
for (const ip of ['2401:db8::9', '::1', '2401:db8:1:2::5']) assert.ok(networkAllowed(ip, networkOf(ip)), ip);
assert.equal(networkOf('System'), null);
console.log('allowed network checks passed');
