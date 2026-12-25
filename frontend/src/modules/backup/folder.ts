/** The folder on this computer that the admin chose, and saving into it. Chrome and Edge on a computer only. */
import { downloadBackup, noteSaved, type BackupStatus } from './api';
import { fileName, isWhole, toDelete } from './rules';

type Permission = 'granted' | 'denied' | 'prompt';
type Folder = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<Permission>;
  requestPermission(o: { mode: 'readwrite' }): Promise<Permission>;
  keys(): AsyncIterable<string>;
};
type PickerWindow = Window & { showDirectoryPicker?: (o: { id: string; mode: 'readwrite'; startIn: string }) => Promise<Folder> };

export const canKeepFolder = (): boolean => typeof (window as PickerWindow).showDirectoryPicker === 'function';

function store<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('fams-backup', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('folders');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('folders', mode);
      const request = work(tx.objectStore('folders'));
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error); };
    };
  });
}

/** Kept per company: one computer may serve two. */
export const savedFolder = (company: number): Promise<Folder | undefined> => store('readonly', (s) => s.get(company)).catch(() => undefined);
export const forgetFolder = (company: number): Promise<undefined> => store('readwrite', (s) => s.delete(company));

/** Null when the person closes the window without choosing. */
export async function chooseFolder(company: number): Promise<Folder | null> {
  try {
    const folder = await (window as PickerWindow).showDirectoryPicker!({ id: 'fams-backup', mode: 'readwrite', startIn: 'documents' });
    await store('readwrite', (s) => s.put(folder, company));
    return folder;
  } catch (err) {
    if ((err as Error).name === 'AbortError') return null;
    throw err;
  }
}

export const mayWrite = async (folder: Folder): Promise<boolean> => (await folder.queryPermission({ mode: 'readwrite' })) === 'granted';
/** Only works straight after a click. */
export const askToWrite = async (folder: Folder): Promise<boolean> => (await folder.requestPermission({ mode: 'readwrite' })) === 'granted';

/** Throws when the folder has been moved or deleted. */
export async function hasToday(folder: Folder, company: number): Promise<boolean> {
  const today = fileName(company, new Date());
  for await (const name of folder.keys()) if (name === today) return true;
  return false;
}

/** Saves today's file and clears old ones. The browser puts the file in place only once it is whole. */
export async function saveBackup(folder: Folder, company: number): Promise<BackupStatus> {
  const file = await downloadBackup();
  if (!isWhole(file)) throw new Error('The backup did not finish downloading. Try again.');
  const handle = await folder.getFileHandle(fileName(company, new Date()), { create: true });
  const out = await handle.createWritable();
  await out.write(file as BufferSource);
  await out.close();
  if ((await handle.getFile()).size !== file.length) throw new Error('The backup was not saved fully. Is the disk full?');

  const names: string[] = [];
  for await (const name of folder.keys()) names.push(name);
  // An old file that cannot be deleted is no reason to call today's backup a failure
  for (const name of toDelete(names, company)) await folder.removeEntry(name).catch(() => {});
  return noteSaved();
}

export const folderProblem = (err: unknown): string => {
  const { name, message } = err as Error;
  if (name === 'NotFoundError') return 'FAMS cannot find the backup folder. It may have been moved or deleted. Choose it again.';
  if (name === 'NotAllowedError') return 'The browser did not allow FAMS to save in that folder.';
  if (name === 'QuotaExceededError') return 'This computer’s disk is full.';
  return message || 'The backup did not work.';
};
