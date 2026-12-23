/**
 * After an update the app's files get new names and the old ones are removed. A tab
 * opened before the update then fails to load a screen it has not opened yet. Reloading
 * fetches the new version; this does it once, and never twice within a minute, so a
 * real outage cannot cause a reload loop.
 */
const KEY = 'fams_reloaded_for_update';
const QUIET_MS = 60_000;

const STALE = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS/i;

export function isStaleVersionError(error: unknown): boolean {
  const message = String((error as Error | undefined)?.message ?? error ?? '');
  return STALE.test(message);
}

let reloading = false;
/** The page is on its way out: what fails on it now is not worth reporting or showing. */
export const isReloading = () => reloading;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** True when it reloaded; false when it already did so in the last minute. */
export function reloadForNewVersion(
  store: Store = sessionStorage,
  reload: () => void = () => window.location.reload(),
  now = Date.now(),
): boolean {
  try {
    if (now - Number(store.getItem(KEY) ?? 0) < QUIET_MS) return false;
    store.setItem(KEY, String(now));
  } catch {
    return false; // storage blocked: cannot guard against a loop, so leave the page alone
  }
  reload();
  reloading = true;
  return true;
}

export function installStaleVersionReload(): void {
  window.addEventListener('vite:preloadError', () => {
    reloadForNewVersion();
  });
}
