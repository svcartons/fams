/** Counts per address in a time window. */
export function limiter(max: number, windowMs: number) {
  const seen = new Map<string, { count: number; resetAt: number }>();
  return {
    blocked: (ip: string) => {
      const w = seen.get(ip);
      return !!w && Date.now() < w.resetAt && w.count >= max;
    },
    hit: (ip: string) => {
      const now = Date.now();
      if (seen.size > 5000) seen.clear();
      const w = seen.get(ip);
      if (!w || now >= w.resetAt) seen.set(ip, { count: 1, resetAt: now + windowMs });
      else w.count += 1;
    },
  };
}
