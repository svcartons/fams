import { companyId, ownerDatabase } from '../db';
import { companyKey, currentCompany, runAsCompany } from '../core/tenant';
import { mergeSettings, SETTINGS_DEFAULTS } from './settingsDefaults';

type Settings = Record<string, string>;

const cache = new Map<number, { saved: Settings; settings: Settings; at: number }>();
const refreshTimers = new Map<number, ReturnType<typeof setTimeout>>();
/** Counts clearings, so that a read begun before one is not kept after it. */
let clearings = 0;
const TTL_MS = 30_000;

function scheduleRefresh(company: number): void {
  const previous = refreshTimers.get(company);
  if (previous) clearTimeout(previous);
  const context = currentCompany();
  const timer = setTimeout(() => {
    refreshTimers.delete(company);
    const refresh = () => load(true);
    const next = context ? runAsCompany(context, refresh) : refresh();
    next.catch(() => { /* An expired entry causes the next request to retry the database. */ });
  }, TTL_MS - 5_000);
  timer.unref();
  refreshTimers.set(company, timer);
}

async function load(force: boolean) {
  const company = companyKey();
  const now = Date.now();
  const hit = cache.get(company);
  if (!force && hit && now - hit.at < TTL_MS) return hit;
  const before = clearings;
  const rows = await ownerDatabase.$queryRaw<{ setting_key: string; setting_value: string }[]>`
    SELECT setting_key, setting_value FROM read_company_settings(${companyId()}::integer)`;
  const saved: Settings = Object.fromEntries(rows.map((r) => [r.setting_key, r.setting_value]));
  const read = { saved, settings: mergeSettings(saved), at: now };
  if (before === clearings) {
    cache.set(company, read);
    scheduleRefresh(company);
  }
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
  const company = companyKey();
  cache.delete(company);
  const timer = refreshTimers.get(company);
  if (timer) clearTimeout(timer);
  refreshTimers.delete(company);
}

/** Apply a successful local write without making the next kiosk request reload every setting. */
export function updateSavedSettings(changes: Record<string, string>): void {
  clearings += 1;
  const company = companyKey();
  const prior = cache.get(company);
  if (!prior || Date.now() - prior.at >= TTL_MS) {
    cache.delete(company);
    return;
  }
  const saved = { ...prior.saved, ...changes };
  cache.set(company, { saved, settings: mergeSettings(saved), at: Date.now() });
  scheduleRefresh(company);
}

export { SETTINGS_DEFAULTS };
