import prisma, { settingKey } from '../db';

/** The supervisor settings are for these. Any other kind of account gets nothing from them. */
const STAFF = ['supervisor', 'hr'];

/** Admins always may. Supervisors and HR may when the setting says so; `unset` is the answer before anyone has saved it. */
export async function staffMay(role: string | undefined, setting: `perm_supervisor_${string}`, unset = false): Promise<boolean> {
  if (role === 'admin') return true;
  if (!role || !STAFF.includes(role)) return false;
  const saved = (await prisma.systemSetting.findUnique({ where: settingKey(setting) }))?.value;
  return unset ? saved !== 'false' : saved === 'true';
}

export const maySeeSalaries = (role: string | undefined) => staffMay(role, 'perm_supervisor_salary_view', true);
export const maySeeWorkers = (role: string | undefined) => staffMay(role, 'perm_supervisor_worker_view', true);

/** A worker as other people may see them: never the face data, and pay only for those who may see salaries. */
export function shownWorker<T extends { faceDescriptor?: unknown; dailyWage?: unknown; overtimeRate?: unknown }>(worker: T, pay: boolean) {
  const { faceDescriptor, dailyWage, overtimeRate, ...rest } = worker;
  return { ...rest, hasFace: !!faceDescriptor, ...(pay && { dailyWage, overtimeRate }) };
}
