/** Which work date a moment belongs to under the saved rollover setting. */
import prisma from '../../db';
import { computeWorkDate } from './workDate';

let cachedMidnightAlgo: boolean | null = null;
let cacheLoadedAt = 0;
const CACHE_TTL_MS = 60_000;

/** Load midnightAlgo setting (true = calendar midnight IST, false = 6 AM IST shift cutoff). */
export async function useMidnightRollover(): Promise<boolean> {
  const now = Date.now();
  if (cachedMidnightAlgo !== null && now - cacheLoadedAt < CACHE_TTL_MS) {
    return cachedMidnightAlgo;
  }
  try {
    const row = await prisma.systemSetting.findUnique({ where: { key: 'midnightAlgo' } });
    cachedMidnightAlgo = row?.value !== 'false';
  } catch {
    cachedMidnightAlgo = true;
  }
  cacheLoadedAt = now;
  return cachedMidnightAlgo!;
}

export function clearWorkDateCache() {
  cachedMidnightAlgo = null;
  cacheLoadedAt = 0;
}

export async function getWorkDateForTimestamp(date: Date = new Date()): Promise<string> {
  const midnight = await useMidnightRollover();
  return computeWorkDate(date, midnight);
}

export async function getTodayWorkDate(): Promise<string> {
  return getWorkDateForTimestamp(new Date());
}

/** The punches needed to tell where a worker stands: today's, and any shift that may still be open. */
export function statusEventsWhere(todayWorkDate: string, now: Date = new Date()) {
  return { OR: [{ workDate: todayWorkDate }, { timestamp: { gte: new Date(now.getTime() - 48 * 60 * 60 * 1000) } }] };
}
