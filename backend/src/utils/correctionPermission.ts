import prisma, { settingKey } from '../db';

/** Admins always may approve corrections; others only when the setting says so. */
export async function mayApproveCorrections(role: string | undefined): Promise<boolean> {
  if (role === 'admin') return true;
  const setting = await prisma.systemSetting.findUnique({ where: settingKey('perm_supervisor_correction_approve') });
  return setting?.value === 'true';
}
