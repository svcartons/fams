# Kiosk Sleep and Double-Tap Wake Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When idle, the browser kiosk stops its camera and shows a black screen. Only a double-tap wakes it, and once asleep it stops keeping the display on after a set time.

**Architecture:**
- Pure timing and gesture rules live in `kioskRules.ts`, which has Node tests.
- A small wake-lock helper wraps `navigator.wakeLock` and fails silently.
- `KioskMode.tsx` replaces its `idle` status and its slow-scan "dozing" mode with a `sleeping` status: camera off, a double-tap overlay, and a wake-lock release timer.
- One new setting, `kiosk_screen_off_min`, sets that timer.

**Tech Stack:** React 18 + TypeScript (Vite), Node 22.18+ test scripts that import `.ts` directly, Express settings defaults.

**Spec:** `docs/superpowers/specs/2026-12-02-kiosk-sleep-design.md`

## Global Constraints

- **Wake gesture:** only a double-tap wakes the kiosk: two `pointerdown` events at most 400 ms and 60 px apart. Faces and single taps never wake it.
- **When it sleeps:** after `kiosk_idle_timeout` seconds (default 30) with no face seen.
- **New setting:** `kiosk_screen_off_min`, default `'5'` (minutes). `0` releases the wake lock as soon as the kiosk sleeps.
- **Wake lock:** failures, including an unsupported API or plain HTTP, are silent and never block scanning.
- **Unchanged:** matching, punch rules, the offline queue and sync, and the face list refresh. Refresh and sync keep running while asleep.
- **No new dependencies.**

## Review Focus

1. **Double-tap while the camera is starting:** a second wake must not open a second stream. Wake is ignored unless the status is `sleeping`.
2. **Idle timeout reached while a result overlay is showing** (success, duplicate): the kiosk must not sleep over the overlay. Sleep is only checked inside the scan loop, while scanning.
3. **Tab hidden and then shown again while asleep:** it stays asleep, and the wake lock is requested again only if the screen-off timer has not run out.
4. **Bad values in the settings:** `kiosk_screen_off_min` set to `'junk'` or `'-3'` becomes 5 and 0 respectively. `screenOffDelayMs` covers this in Task 1.
5. **The kiosk is closed while asleep:** unmounting releases the wake lock and clears the timer.

---

### Task 1: Gesture and timer rules

**Files:**
- Modify: `frontend/src/app/utils/kioskRules.ts`
- Test: `frontend/scripts/test-kiosk-rules.mjs`

**Interfaces:**
- Produces:
  - `type Tap = { t: number; x: number; y: number }`
  - `isDoubleTap(prev: Tap | null, next: Tap): boolean`
  - `screenOffDelayMs(raw?: string): number`
  - `DOUBLE_TAP_MS = 400` and `DOUBLE_TAP_PX = 60`
- Removes: `nextScanDelayMs` and `DOZE_SCAN_MS`

- [ ] **Step 1: Write the failing test.** Replace the three `nextScanDelayMs` asserts and the import with these:

```js
import { clampThreshold, confirmWindowMs, isDoubleTap, screenOffDelayMs } from '../src/app/utils/kioskRules.ts';
const tap = (t, x = 100, y = 100) => ({ t, x, y });
assert.equal(isDoubleTap(null, tap(0)), false);
assert.equal(isDoubleTap(tap(0), tap(300)), true);
assert.equal(isDoubleTap(tap(0), tap(400)), true);
assert.equal(isDoubleTap(tap(0), tap(401)), false, 'too slow');
assert.equal(isDoubleTap(tap(0), tap(200, 200, 100)), false, 'too far apart');
assert.equal(isDoubleTap(tap(500), tap(400)), false, 'out of order');
assert.equal(screenOffDelayMs('5'), 300_000);
assert.equal(screenOffDelayMs('0'), 0);
assert.equal(screenOffDelayMs(undefined), 300_000);
assert.equal(screenOffDelayMs('junk'), 300_000);
assert.equal(screenOffDelayMs('-3'), 0);
```

- [ ] **Step 2: Run the test and confirm it fails.** Run `cd frontend && npm test`. Expected: it fails with an import error, because `isDoubleTap` does not exist yet.
- [ ] **Step 3: Implement both functions in `kioskRules.ts`, and delete `nextScanDelayMs` and `DOZE_SCAN_MS`.**
  - The distance check uses `Math.hypot(dx, dy) <= DOUBLE_TAP_PX`.
  - The time check is `0 <= next.t - prev.t <= DOUBLE_TAP_MS`.
  - Negative minutes clamp to 0, and a value that isn't a number gives 5.
- [ ] **Step 4: Run the test and confirm it passes.** `npm test` prints `kiosk rule checks passed`.
- [ ] **Step 5: Commit.** Message: "Add kiosk double-tap and screen-off rules".

### Task 2: Wake-lock helper

**Files:**
- Create: `frontend/src/app/utils/wakeLock.ts`
- Test: `frontend/scripts/test-wake-lock.mjs`, and add it to the frontend `test` script with `&&`

**Interfaces:**
- Produces `createWakeLock(nav?: { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }): { hold(): Promise<void>; release(): Promise<void> }`.
  - `nav` defaults to `globalThis.navigator`.
  - `hold()` does nothing when a lock is already held.
  - Both functions swallow errors.
  - When the browser drops the lock (its `release` event fires), the helper forgets it, so the next `hold()` asks again.

- [ ] **Step 1: Write the failing test.** Use a fake `nav` whose `request` counts calls and returns `{ release, addEventListener }`. Assert that:
  - `hold(); hold()` makes 1 request;
  - `release()` calls the sentinel's `release` once;
  - `hold()` after `release()` makes a 2nd request;
  - `createWakeLock({})` (no API), then `hold()` and `release()`, resolves without throwing;
  - a `request` that rejects makes `hold()` resolve without throwing.
- [ ] **Step 2: Run it and confirm it fails.** Run `node scripts/test-wake-lock.mjs`. Expected: the module is not found.
- [ ] **Step 3: Implement `createWakeLock`** as specified under Interfaces.
- [ ] **Step 4: Run the tests and confirm they pass.** Run `npm test`; both scripts pass.
- [ ] **Step 5: Commit.** Message: "Add silent screen wake-lock helper".

### Task 3: Sleeping state in the kiosk

**Files:**
- Modify: `frontend/src/app/components/KioskMode.tsx`, specifically:
  - the status union (~87);
  - the refs (~144–146);
  - `pauseForHiddenTab` (~230);
  - the start flow (~375);
  - the scan loop's no-face branch (~556–570) and its scheduling (~708);
  - `startCamera` (~733);
  - the visibility effect (~770–783);
  - the status lists (~789, ~815);
  - `resumeFromIdle` (~834);
  - the stage label and overlay (~969–987).
- Modify: `frontend/src/styles/globals.css`: rename the `fams-kiosk-idle-*` styles to `fams-kiosk-sleep-*`, make the background near-black, and add `touch-action: manipulation`.

**Interfaces:**
- Consumes from Task 1: `isDoubleTap` and `screenOffDelayMs`.
- Consumes from Task 2: `createWakeLock`.
- Produces: a `KioskRuntimeSettings.screenOffMs: number`, parsed with `screenOffDelayMs(settings.kiosk_screen_off_min)`.

- [ ] **Step 1: Rename the `idle` status to `sleeping` everywhere in this file, and delete `dozingRef` and the slow-scan logic.**
  - The scan loop schedules with `runtimeRef.current.scanIntervalMs` directly.
- [ ] **Step 2: Add a `goToSleep()` callback.** It:
  - calls `stopCameraAndScan()`;
  - calls `setCameraReady(false)`;
  - sets the status to `sleeping` and the message to `'Double-tap to start'`;
  - starts `screenOffTimerRef = setTimeout(wakeLock.release, runtimeRef.current.screenOffMs)`, or releases at once when the delay is 0.
  - `pauseForHiddenTab` becomes `goToSleep`, and `pausedByVisibilityRef` is removed.
  - In the scan loop's no-face branch, call `goToSleep()` once `Date.now() - lastActivityRef.current > idleTimeoutSec * 1000`.
- [ ] **Step 3: Add `wake()`.**
  - It returns at once unless `statusRef.current === 'sleeping'`.
  - Otherwise it clears the screen-off timer, calls `wakeLock.hold()`, sets `lastActivityRef` to now, sets the status to `scanning` with the message `'Starting camera…'`, and calls `setCameraReady(true)`.
  - The existing camera effect opens the stream.
  - After `play()`, `startCamera` sets the message to `'Face the camera'`.
- [ ] **Step 4: Replace the idle overlay with a sleep overlay.**
  - `onPointerDown` builds a `Tap` from `e.timeStamp`, `e.clientX` and `e.clientY`, and compares it with `lastTapRef`.
  - On a double-tap it calls `wake()` and clears `lastTapRef`; otherwise it stores the tap.
  - Keyboard `Enter` also calls `wake()`, for accessibility.
  - The overlay shows the clock and a dim "Double-tap to start". The stage label shows "Sleeping".
- [ ] **Step 5: Wire up the wake lock.**
  - Keep one `createWakeLock()` instance in a ref.
  - Call `hold()` when scanning first starts (~375).
  - In the visibility effect: when the tab is hidden, call `goToSleep()`. When the tab becomes visible and the kiosk is not sleeping, or is sleeping but the screen-off timer is still running, call `hold()`. Never wake the kiosk here.
  - On unmount, clear the timer and call `release()`.
- [ ] **Step 6: Verify.**
  - `cd frontend && npx tsc --noEmit -p . && npm test && npm run build` gives no type errors, the tests pass and the build succeeds.
  - Then, in the browser pane against a dev server, set `kiosk_idle_timeout` to 5 and confirm that:
    - the overlay appears after 5 seconds, and the camera indicator or tracks stop (`document.querySelector('video').srcObject === null`);
    - a single click does nothing;
    - a double-click wakes the kiosk;
    - switching tabs puts it to sleep, and returning leaves it asleep.
- [ ] **Step 7: Commit.** Message: "Put the kiosk to sleep when idle; wake on double-tap".

### Task 4: Setting, hints and docs

**Files:**
- Modify: `backend/src/utils/settingsDefaults.ts`, to add `kiosk_screen_off_min: '5'` next to `kiosk_idle_timeout`.
- Modify: `frontend/src/api/client.ts`, to add `kiosk_screen_off_min?: string` to `SystemSettings`.
- Modify: `frontend/src/app/components/Settings.tsx` (~1487–1499).
  - Change the idle timeout hint to "Sleeps after this many seconds without a face; double-tap to wake."
  - Add a **Screen off after** `NumberInput` (suffix `mins`) with this hint: "Keeps the display on this long after sleeping, then lets the tablet turn it off. Needs HTTPS; on plain HTTP set the tablet's own screen timeout to about 5 minutes."
- Modify: `README.md`: in the kiosk section, describe sleep and double-tap wake and the tablet screen-timeout tip.

- [ ] **Step 1: Make the edits above.**
- [ ] **Step 2: Verify.**
  - `cd backend && npm test` passes.
  - `cd frontend && npx tsc --noEmit -p . && npm run build` passes.
  - `GET /api/settings` on a fresh database includes `kiosk_screen_off_min: "5"`.
- [ ] **Step 3: Commit.** Message: "Add kiosk screen-off setting and document sleep".
