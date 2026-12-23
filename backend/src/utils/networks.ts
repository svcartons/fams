/** The internet addresses a factory's tablets may check in from. No database access. */
import { BlockList, isIP } from 'net';

/** Wider than this is a whole country's internet, not a factory's. */
const WIDEST = { 4: 8, 6: 32 } as const;

const linesOf = (text: string) => text.split(/[\n,]/).map((l) => l.trim()).filter(Boolean);

function parse(entry: string): { address: string; bits: number; family: 4 | 6 } | null {
  const [address, bitsText, extra] = entry.split('/');
  const family = isIP(address) as 0 | 4 | 6;
  if (!family || extra !== undefined || (bitsText !== undefined && !/^\d{1,3}$/.test(bitsText))) return null;
  const full = family === 4 ? 32 : 128;
  const bits = bitsText === undefined ? full : Number(bitsText);
  return bits >= WIDEST[family] && bits <= full ? { address, bits, family } : null;
}

/** What is wrong with a typed list, or null when it can be used. */
export function networksProblem(text: string): string | null {
  const lines = linesOf(text);
  if (!lines.length) return 'Add at least one network address first.';
  const bad = lines.find((l) => !parse(l));
  return bad ? `"${bad.slice(0, 60)}" is not a network address. Use one like 203.0.113.7.` : null;
}

export function networkAllowed(ip: string, text: string): boolean {
  const family = isIP(ip);
  if (!family) return false;
  const list = new BlockList();
  for (const line of linesOf(text)) {
    const n = parse(line);
    if (n) list.addSubnet(n.address, n.bits, n.family === 4 ? 'ipv4' : 'ipv6');
  }
  return list.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/** What to put in the list for a device: an IPv6 device changes the last half of its address itself. */
export function networkOf(ip: string): string | null {
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) return null;
  const [head, tail = ''] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g || '0').join(':')}::/64`;
}
