/**
 * What a screen last showed, so a reload shows it at once while fresh figures load.
 * Kept for this tab only and for the person who saw it, and dropped when they sign out.
 */
const PREFIX = 'fams_last_';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
type Saved<T> = { at: number; user: string; value: T };

export function remember<T>(name: string, user: string, value: T, store: Store = sessionStorage, now = Date.now()): void {
  try {
    store.setItem(PREFIX + name, JSON.stringify({ at: now, user, value } satisfies Saved<T>));
  } catch {
    /* full or blocked: the screen just loads as usual */
  }
}

/** Null when there is nothing, it is another person's, or it is from another day in India. */
export function recall<T>(name: string, user: string, store: Store = sessionStorage, now = Date.now()): { at: Date; value: T } | null {
  try {
    const saved = JSON.parse(store.getItem(PREFIX + name) ?? 'null') as Saved<T> | null;
    const day = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    if (!saved || saved.user !== user || now - saved.at > MAX_AGE_MS || day(saved.at) !== day(now)) return null;
    return { at: new Date(saved.at), value: saved.value };
  } catch {
    return null;
  }
}

export function forgetAll(store: Store = sessionStorage): void {
  try {
    const names = Array.from({ length: store.length }, (_, i) => store.key(i) ?? '').filter((name) => name.startsWith(PREFIX));
    names.forEach((name) => store.removeItem(name));
  } catch {
    /* blocked */
  }
}
