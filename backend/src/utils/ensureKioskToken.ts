import crypto from 'crypto';
import prisma, { companyId, settingKey } from '../db';
import { companyKey } from '../core/tenant';
import { clearSettingsCache, getSavedSettings } from './settingsCache';

/** Fixed token shipped by older versions; any install still using it is rotated. */
const LEGACY_FIXED_TOKEN = 'fams-kiosk-secure-device-token';

/** A new device credential. With several companies it names its company. */
export function newKioskToken(company = companyKey()): string {
  const secret = crypto.randomBytes(16).toString('hex');
  return company ? `fams-kiosk-${company}.${secret}` : `fams-kiosk-${secret}`;
}

/**
 * Ensure `sec_kiosk_token` holds a random `fams-kiosk-*` credential,
 * creating one when missing, blank, or still the old fixed value.
 */
export async function ensureKioskTokenSetting(): Promise<string> {
  const saved = (row: { value: string } | null) => {
    const value = row?.value.trim();
    return value && value !== LEGACY_FIXED_TOKEN ? value : null;
  };
  const where = settingKey('sec_kiosk_token');
  const existing = saved(await prisma.systemSetting.findUnique({ where }));
  if (existing) {
    await getSavedSettings();
    return existing;
  }

  const result = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kiosk-token:${companyId()}`}))`;
    const made = saved(await tx.systemSetting.findUnique({ where }));
    if (made) return { token: made, created: false };
    const token = newKioskToken();
    await tx.systemSetting.upsert({ where, update: { value: token }, create: { key: 'sec_kiosk_token', value: token } });
    return { token, created: true };
  });
  if (result.created) clearSettingsCache();
  await getSavedSettings();
  if (result.created) console.log('[Kiosk] Generated a new kiosk token');
  return result.token;
}
