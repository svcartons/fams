import crypto from 'crypto';
import prisma from '../db';
import { clearSettingsCache } from './settingsCache';

/** Fixed token shipped by older versions; any install still using it is rotated. */
const LEGACY_FIXED_TOKEN = 'fams-kiosk-secure-device-token';

/**
 * Ensure `sec_kiosk_token` holds a random `fams-kiosk-*` credential,
 * creating one when missing, blank, or still the old fixed value.
 */
export async function ensureKioskTokenSetting(): Promise<string> {
  const existing = (await prisma.systemSetting.findUnique({ where: { key: 'sec_kiosk_token' } }))?.value?.trim();
  if (existing && existing !== LEGACY_FIXED_TOKEN) return existing;

  const token = `fams-kiosk-${crypto.randomBytes(16).toString('hex')}`;
  await prisma.systemSetting.upsert({
    where: { key: 'sec_kiosk_token' },
    update: { value: token },
    create: { key: 'sec_kiosk_token', value: token },
  });
  clearSettingsCache();
  console.log('[Kiosk] Generated a new kiosk token');
  return token;
}
