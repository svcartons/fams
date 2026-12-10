/** Offline punch queue for the web kiosk (IndexedDB with localStorage fallback). */
import { companyOfKioskToken, splitByCompany, trimPhotos, type PunchEvidence } from './punch';
import { getStoredKioskToken } from './token';

export type KioskQueuedEvent = {
  localId: string;
  clientEventId: string;
  employeeCode: string;
  workerName?: string;
  eventType: string;
  method: string;
  confidence: number | null;
  timestamp: string;
  /** Set when the server refused the punch for good; it is then only shown, never sent again */
  rejectedReason?: string;
  rejectedAt?: string;
  /** Whose punch this is; missing means the first company */
  company?: number;
} & PunchEvidence;

const REJECTED_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

const DB_NAME = 'fams_kiosk';
const STORE = 'offline_queue';
const LS_KEY = 'fams_kiosk_offline_queue';
/** localStorage holds about 5 MB; photos give way first, punches never. */
const LS_PHOTO_CHARS = 3_000_000;

function makeId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function readLocalStorage(): KioskQueuedEvent[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalStorage(items: KioskQueuedEvent[]): void {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(trimPhotos(items, LS_PHOTO_CHARS)));
  } catch {
    localStorage.setItem(LS_KEY, JSON.stringify(trimPhotos(items, 0)));
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'localId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetAll(): Promise<KioskQueuedEvent[] | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as KioskQueuedEvent[]) || []);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(item: KioskQueuedEvent): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(item);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbDeleteMany(localIds: string[]): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const id of localIds) store.delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function allQueued(): Promise<KioskQueuedEvent[]> {
  return (await idbGetAll()) ?? readLocalStorage();
}

const currentCompany = () => companyOfKioskToken(getStoredKioskToken());

/** Only the punches of the company this device is paired with; others stay stored, unsent. */
export async function getQueuedEvents(): Promise<KioskQueuedEvent[]> {
  return splitByCompany(await allQueued(), currentCompany()).mine;
}

export async function getHeldCount(): Promise<number> {
  return splitByCompany(await allQueued(), currentCompany()).held;
}

export async function getPendingCount(): Promise<number> {
  return (await getQueuedEvents()).filter((e) => !e.rejectedReason).length;
}

export async function enqueueOfflinePunch(event: {
  clientEventId?: string;
  employeeCode: string;
  workerName?: string;
  eventType?: string;
  method?: string;
  confidence?: number | null;
  timestamp?: string;
} & PunchEvidence): Promise<KioskQueuedEvent> {
  const item: KioskQueuedEvent = {
    localId: makeId(),
    company: currentCompany(),
    clientEventId: event.clientEventId || makeId(),
    employeeCode: event.employeeCode,
    workerName: event.workerName,
    eventType: event.eventType || 'auto',
    method: event.method || 'face',
    confidence: event.confidence ?? null,
    timestamp: event.timestamp || new Date().toISOString(),
    snapshot: event.snapshot,
    livenessAttempts: event.livenessAttempts,
    matchDistance: event.matchDistance,
    threshold: event.threshold,
    livenessEnabled: event.livenessEnabled,
  };

  const ok = await idbPut(item);
  if (!ok) {
    const queue = readLocalStorage();
    queue.push(item);
    writeLocalStorage(queue);
  }
  return item;
}

export async function removeQueuedByLocalIds(localIds: string[]): Promise<void> {
  if (localIds.length === 0) return;
  const ok = await idbDeleteMany(localIds);
  if (!ok) {
    const ids = new Set(localIds);
    writeLocalStorage(readLocalStorage().filter((e) => !ids.has(e.localId)));
  }
}

export async function removeQueuedByClientEventIds(clientEventIds: string[]): Promise<void> {
  if (clientEventIds.length === 0) return;
  const all = await getQueuedEvents();
  const toRemove = all
    .filter((e) => clientEventIds.includes(e.clientEventId))
    .map((e) => e.localId);
  await removeQueuedByLocalIds(toRemove);
}

export async function markRejected(items: { clientEventId: string; reason: string }[]): Promise<void> {
  const reasons = new Map(items.map((i) => [i.clientEventId, i.reason]));
  const changed = (await getQueuedEvents())
    .filter((e) => reasons.has(e.clientEventId))
    .map(({ snapshot: _photo, ...e }) => ({ ...e, rejectedReason: reasons.get(e.clientEventId), rejectedAt: new Date().toISOString() }));
  for (const item of changed) {
    if (!(await idbPut(item))) {
      writeLocalStorage(readLocalStorage().map((e) => (e.localId === item.localId ? item : e)));
    }
  }
}

/** Refused punches still worth showing; older ones are dropped (the audit log keeps them). */
export async function getRejected(now: number = Date.now()): Promise<KioskQueuedEvent[]> {
  const rejected = (await getQueuedEvents()).filter((e) => e.rejectedReason);
  const old = rejected.filter((e) => now - Date.parse(e.rejectedAt ?? e.timestamp) > REJECTED_KEPT_MS);
  await removeQueuedByLocalIds(old.map((e) => e.localId));
  return rejected.filter((e) => !old.includes(e));
}
