import { staffMay } from './staffPermission';

/** Admins always may approve corrections; others only when the setting says so. */
export const mayApproveCorrections = (role: string | undefined): Promise<boolean> => staffMay(role, 'perm_supervisor_correction_approve');
