import crypto from 'crypto';
import prisma, { settingKey } from '../db';
import { companyKey } from '../core/tenant';
import { clearSettingsCache } from './settingsCache';

/** Fixed token shipped by older versions; any install still using it is rotated. */
const LEGACY_FIXED_TOKEN = 'fams-kiosk-secure-device-token';

/** A new device credential. With several companies it names its company. */
export function newKioskToken(): string {
  const secret = crypto.randomBytes(16).toString('hex');
  const company = companyKey();
  return company ? `fams-kiosk-${company}.${secret}` : `fams-kiosk-${secret}`;
}

/**
 * Ensure `sec_kiosk_token` holds a random `fams-kiosk-*` credential,
 * creating one when missing, blank, or still the old fixed value.
 */
export async function ensureKioskTokenSetting(): Promise<string> {
  const existing = (await prisma.systemSetting.findUnique({ where: settingKey('sec_kiosk_token') }))?.value?.trim();
  if (existing && existing !== LEGACY_FIXED_TOKEN) return existing;

  const token = newKioskToken();
  await prisma.systemSetting.upsert({
    where: settingKey('sec_kiosk_token'),
    update: { value: token },
    create: { key: 'sec_kiosk_token', value: token },
  });
  clearSettingsCache();
  console.log('[Kiosk] Generated a new kiosk token');
  return token;
}
