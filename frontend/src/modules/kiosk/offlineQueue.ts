/** Offline punch queue for the web kiosk (IndexedDB with localStorage fallback). */
import { companyOfKioskToken, splitByCompany, trimPhotos, type PunchEvidence } from './punch.ts';
import { getStoredKioskToken } from './token.ts';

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

export function makeId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function validateQueue(value: unknown): KioskQueuedEvent[] {
  if (!Array.isArray(value) || !value.every(e =>
    e && ['localId', 'clientEventId', 'employeeCode', 'eventType', 'method', 'timestamp']
      .every(key => typeof e[key] === 'string' && e[key].trim()) &&
    Number.isFinite(Date.parse(e.timestamp)) &&
    (e.company === undefined || (Number.isSafeInteger(e.company) && e.company > 0))
  )) throw new Error('Invalid saved attendance. Preserve device data for recovery.');
  return value;
}

function readLocalStorage(): KioskQueuedEvent[] {
  const raw = localStorage.getItem(LS_KEY);
  return raw === null ? [] : validateQueue(JSON.parse(raw));
}

// Prevent two tabs from overwriting each other's fallback queue.
async function editFallback(edit: (items: KioskQueuedEvent[]) => KioskQueuedEvent[]) {
  const update = () => {
    const before = readLocalStorage();
    const after = edit(before);
    if (after.length !== before.length || after.some((item, i) => item !== before[i])) {
      writeLocalStorage(after);
    }
  };
  if (globalThis.navigator?.locks) await navigator.locks.request(LS_KEY, update);
  else update();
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
      let abandoned = false;
      const timeout = setTimeout(() => { abandoned = true; resolve(null); }, 4000);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'localId' });
        }
      };
      req.onblocked = () => { clearTimeout(timeout); abandoned = true; resolve(null); };
      req.onsuccess = () => {
        clearTimeout(timeout);
        if (abandoned) { req.result.close(); return; }
        req.result.onversionchange = () => req.result.close();
        resolve(req.result);
      };
      req.onerror = () => { clearTimeout(timeout); resolve(null); };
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
      tx.onabort = () => resolve(null);
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve((req.result as KioskQueuedEvent[]) || []);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    } finally {
      db.close();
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
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      db.close();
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
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    } finally {
      db.close();
    }
  });
}

export async function readQueueState() {
  // Failed writes can land in fallback even while IndexedDB reads succeed.
  const primary = await idbGetAll();
  let damaged = primary === null && typeof indexedDB !== 'undefined';
  const items: KioskQueuedEvent[] = [];
  for (const entry of primary ?? []) {
    try { items.push(...validateQueue([entry])); } catch { damaged = true; }
  }
  try { items.push(...readLocalStorage()); } catch { damaged = true; }
  return { ...splitByCompany(items, currentCompany()), damaged };
}

async function allQueued(): Promise<KioskQueuedEvent[]> {
  const state = await readQueueState();
  if (!state.mine.length && state.damaged) throw new Error('Cannot read all saved punches');
  return state.mine;
}

const currentCompany = () => companyOfKioskToken(getStoredKioskToken());

/** Only the punches of the company this device is paired with; others stay stored, unsent. */
export async function getQueuedEvents(): Promise<KioskQueuedEvent[]> {
  return allQueued();
}

export async function getHeldCount(): Promise<number> {
  return (await readQueueState()).held;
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

  let ok = await idbPut(item);
  if (!ok && item.snapshot) {
    const { snapshot: _photo, ...withoutPhoto } = item;
    ok = await idbPut(withoutPhoto);
  }
  if (!ok) {
    await editFallback(queue => [...queue, item]);
  }
  return item;
}

export async function removeQueuedByLocalIds(localIds: string[]): Promise<void> {
  if (localIds.length === 0) return;
  const ids = new Set(localIds);
  await idbDeleteMany(localIds);
  // A corrupt fallback must not prevent clearing acknowledged IndexedDB records.
  try { readLocalStorage(); } catch { return; }
  await editFallback(items => items.filter(e => !ids.has(e.localId)));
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
  const updates = new Map(changed.map(item => [item.localId, item]));
  let fallbackReadable = true;
  try { readLocalStorage(); } catch { fallbackReadable = false; }
  if (fallbackReadable) await editFallback(items => items.map(e => {
    const replacement = updates.get(e.localId);
    updates.delete(e.localId);
    return replacement ?? e;
  }));
  for (const item of updates.values()) {
    if (!(await idbPut(item))) throw new Error('Could not save refusal');
  }
}

/** Refused punches still worth showing; older ones are dropped (the audit log keeps them). */
export async function getRejected(now: number = Date.now()): Promise<KioskQueuedEvent[]> {
  const rejected = (await getQueuedEvents()).filter((e) => e.rejectedReason);
  const old = rejected.filter((e) => now - Date.parse(e.rejectedAt ?? e.timestamp) > REJECTED_KEPT_MS);
  await removeQueuedByLocalIds(old.map((e) => e.localId));
  return rejected.filter((e) => !old.includes(e));
}
