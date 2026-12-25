import prisma from '../db';
import { companyKey } from '../core/tenant';
import { mergeSettings, SETTINGS_DEFAULTS } from './settingsDefaults';

type Settings = Record<string, string>;

const cache = new Map<number, { saved: Settings; settings: Settings; at: number }>();
/** Counts clearings, so that a read begun before one is not kept after it. */
let clearings = 0;
const TTL_MS = 30_000;

async function load(force: boolean) {
  const company = companyKey();
  const now = Date.now();
  const hit = cache.get(company);
  if (!force && hit && now - hit.at < TTL_MS) return hit;
  const before = clearings;
  const rows = await prisma.systemSetting.findMany();
  const saved: Settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const read = { saved, settings: mergeSettings(saved), at: now };
  if (before === clearings) cache.set(company, read);
  return read;
}

export async function getSettingsMap(force = false): Promise<Settings> {
  return (await load(force)).settings;
}

/** Only what the company has saved, without the defaults. */
export async function getSavedSettings(): Promise<Partial<Settings>> {
  return (await load(false)).saved;
}

export function clearSettingsCache(): void {
  clearings += 1;
  cache.delete(companyKey());
}

export { SETTINGS_DEFAULTS };
