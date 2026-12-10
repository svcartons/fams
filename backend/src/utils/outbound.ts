/**
 * Alerts that leave the server on a company admin's say-so. With one company that admin
 * owns the server. With several, they must not reach its network or flood its mail account.
 */
import dns from 'dns';
import https from 'https';
import net from 'net';
import { companyKey, isMultiCompany } from '../core/tenant';

const privateV4 = new net.BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3],
] as const) privateV4.addSubnet(address, prefix, 'ipv4');

const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const tunnelV6 = new net.BlockList();
tunnelV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !privateV4.check(address, 'ipv4');
  return family === 6 && globalV6.check(address, 'ipv6') && !tunnelV6.check(address, 'ipv6');
}

/** Checks the address actually connected to, so a name cannot change its answer in between. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4);
    if (!addresses.every((a) => isPublicAddress(a.address))) {
      return callback(new Error('Webhook address is not public'), '', 4);
    }
    if (options.all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** Returns the HTTP status. Redirects are never followed when there are several companies. */
export async function postWebhook(url: string, body: string): Promise<number> {
  const headers = { 'Content-Type': 'application/json' };
  if (!isMultiCompany()) return (await fetch(url, { method: 'POST', headers, body })).status;

  const target = new URL(url);
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (target.protocol !== 'https:' || (net.isIP(host) && !isPublicAddress(host))) {
    throw new Error('Webhook must be a public https address');
  }
  return new Promise((resolve, reject) => {
    const request = https.request(target, { method: 'POST', headers, lookup: publicLookup, timeout: 10_000 }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    request.on('timeout', () => request.destroy(new Error('Webhook timed out')));
    request.on('error', reject);
    request.end(body);
  });
}

const MAX_RECIPIENTS = 5;
const MAX_PER_HOUR = 20;
const sent = new Map<number, { count: number; resetAt: number }>();

/** Whether this company may send another alert email through the shared account. */
export function mayEmail(to: string, now = Date.now()): boolean {
  if (!isMultiCompany()) return true;
  if (to.split(/[,;]/).filter((a) => a.trim()).length > MAX_RECIPIENTS) return false;
  const company = companyKey();
  let window = sent.get(company);
  if (!window || now >= window.resetAt) sent.set(company, (window = { count: 0, resetAt: now + 60 * 60 * 1000 }));
  return ++window.count <= MAX_PER_HOUR;
}
