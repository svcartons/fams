import prisma from '../db';
import { companyKey } from '../core/tenant';
import { mergeSettings, SETTINGS_DEFAULTS } from './settingsDefaults';

const cache = new Map<number, { settings: Record<string, string>; at: number }>();
const TTL_MS = 30_000;

export async function getSettingsMap(force = false): Promise<Record<string, string>> {
  const company = companyKey();
  const now = Date.now();
  const hit = cache.get(company);
  if (!force && hit && now - hit.at < TTL_MS) return hit.settings;
  const rows = await prisma.systemSetting.findMany();
  const fromDb = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const settings = mergeSettings(fromDb);
  cache.set(company, { settings, at: now });
  return settings;
}

export function clearSettingsCache(): void {
  cache.delete(companyKey());
}

export { SETTINGS_DEFAULTS };
