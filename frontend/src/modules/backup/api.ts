import { getStoredSessionToken } from '../../api/client';

export type BackupStatus = { company: number; on: boolean; turnedOff: boolean; lastSaved: string | null; lastFailed: string | null; by: string | null };

async function call(path: string, method = 'GET'): Promise<Response> {
  const token = getStoredSessionToken();
  const res = await fetch(`/api/backup${path}`, { method, credentials: 'include', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not reach FAMS. Check the internet and try again.');
  return res;
}

export const getBackupStatus = async (): Promise<BackupStatus> => (await call('/status')).json();
export const noteSaved = async (): Promise<BackupStatus> => (await call('/saved', 'POST')).json();
export const noteOff = async (): Promise<BackupStatus> => (await call('/off', 'POST')).json();
export const noteFailed = async (): Promise<BackupStatus> => (await call('/failed', 'POST')).json();
export const downloadBackup = async (): Promise<Uint8Array> => new Uint8Array(await (await call('')).arrayBuffer());
