# Kiosk Module Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** split the 1,067-line `KioskMode.tsx` and its helper files into `frontend/src/modules/kiosk/`, with no change in behaviour, so the live check can be added later as its own file.

**Architecture:**
- **Pure logic** goes in small, tested `.ts` files: settings parsing, the match-confirmation rule, statuses, and recording a punch online or offline with its dependencies passed in.
- **Browser-only code** goes in two hooks, `useCamera` and `useSleep`, plus a face-api wrapper.
- **Screens** become small components.
- **The page:** `KioskPage.tsx` keeps the status, the scan loop and the wiring, at about 350 lines.
- **The module's public API:** `modules/kiosk/index.ts`.

**Tech Stack:** React 18 + TypeScript (Vite) and face-api.js. Tests are Node 22.18+ scripts that import `.ts` directly, so any file a test imports must not import `face-api.js`, React or `@/` aliases.

**Spec:** `docs/MODULES.md`, step 1 and the "Rules" section.

## Global Constraints

- **No behaviour change.** Keep every status, message text, CSS class name, timing constant, API call and URL exactly as today.
- **Use `git mv`** for moved files, so their history follows them.
- **Paths:** all new code goes under `frontend/src/modules/kiosk/`. Other code imports the kiosk only from `modules/kiosk/index.ts`. The exception is `clampThreshold`, which `Settings.tsx` imports from the index.
- **Imports into the module:** the kiosk imports backend calls from `frontend/src/api/client.ts`, through a re-export in `modules/kiosk/api.ts`. Moving those functions out of `client.ts` is a later step.
- **Size:** no new file over 400 lines, and `KioskPage.tsx` at most about 350.
- **No new dependencies.**

## Review Focus

1. **Stale state across the new hooks.** `useSleep` and `useCamera` must read the status through the shared `statusRef`, not a captured `status`, or the sleep and camera races fixed in PR #5 come back. Task 6 browser check items 4 and 5.
2. **The camera stopping when it shouldn't, or not when it should,** because cleanup order changed between hooks on unmount and on going to `pairing`. Task 6 check item 6.
3. **The match-confirm window:** the extracted `nextConfirm` must still need two matches within `scanInterval + 3000 ms`, and a different worker must restart the count. Task 2 tests.
4. **Online and offline punch outcomes:** duplicate, offline queued, auth failure leading to re-pair, and an error with the offline queue on falling back to the queue. Each must map to the same screen as today. Task 3 tests.
5. **Offline sync:** a merged or skipped result removes the item from the queue, and a 401 triggers re-pair. Task 3 tests.

---

### Task 1: Create the module folder and move the existing helpers

**Files:**
- `git mv` these files:
  - `frontend/src/app/utils/kioskRules.ts` to `frontend/src/modules/kiosk/rules.ts`;
  - `frontend/src/app/utils/kioskOfflineQueue.ts` to `frontend/src/modules/kiosk/offlineQueue.ts`;
  - `frontend/src/app/utils/kioskToken.ts` to `frontend/src/modules/kiosk/token.ts`;
  - `frontend/src/app/utils/wakeLock.ts` to `frontend/src/modules/kiosk/wakeLock.ts`;
  - `frontend/src/app/components/KioskMode.tsx` to `frontend/src/modules/kiosk/KioskPage.tsx`, keeping the export name `KioskMode` until Task 6;
  - `frontend/src/app/components/PwaInstallButton.tsx` to `frontend/src/modules/kiosk/components/PwaInstallButton.tsx`, but only if the kiosk is its only importer. Check with grep first, and otherwise leave it.
- Create `frontend/src/modules/kiosk/index.ts`, exporting `KioskMode` from `./KioskPage` and `clampThreshold` from `./rules`.
- Create `frontend/src/modules/kiosk/api.ts`, re-exporting the calls the kiosk uses from `../../api/client`: `getSettings`, `getFaceDescriptors`, `logAttendance`, `bulkSyncAttendance`, `bootstrapKioskToken`, `kioskGooglePair`, `getGoogleClientId` and the `SystemSettings` type.
- Update the importers:
  - `frontend/src/app/App.tsx`: the lazy import becomes `import('../modules/kiosk')`;
  - `frontend/src/app/components/Settings.tsx`: `clampThreshold` now comes from `../../modules/kiosk`;
  - `frontend/scripts/test-kiosk-rules.mjs` and `test-wake-lock.mjs`: the new paths;
  - `KioskPage.tsx`: its relative imports, with API calls now through `./api`.
- `faceQuality.ts` stays in `app/utils`. It belongs to the future **faces** module, and enrollment uses it too.

- [ ] **Step 1: Move the files and fix the imports.**
- [ ] **Step 2: Verify.**
  - `cd frontend && npm test` gives `kiosk rule checks passed` and `wake lock checks passed`.
  - In the scratch copy, `npx tsc --noEmit -p .` gives no output, and `npm run build` succeeds.
  - `grep -rn "app/utils/kiosk\|components/KioskMode" frontend/src` finds nothing.
- [ ] **Step 3: Commit.** Message: "Move kiosk files into modules/kiosk".

### Task 2: Pure settings, statuses and the match-confirmation rule

**Files:**
- Create `frontend/src/modules/kiosk/settings.ts`, moved out of `KioskPage.tsx`: the `KioskRuntimeSettings` type, `defaultRuntime` and `parseRuntimeSettings(settings: Partial<Record<string, string>>): KioskRuntimeSettings`. It must not import the `SystemSettings` type through `@/`; a structural type is fine.
- Modify `frontend/src/modules/kiosk/rules.ts`:
  - move in `KioskStatus`, `AWAKE_STATES`, `CAMERA_STATES` and `isAuthFailure(err: unknown): boolean`;
  - add `nextConfirm(pending: Pending | null, label: string, now: number, intervalMs: number): { pending: Pending; confirmed: boolean }`, where `type Pending = { employeeCode: string; count: number; at: number }`. It is extracted from the scan loop's two-scan rule, and `confirmed` is true when the new count is 2 or more.
- Test: `frontend/scripts/test-kiosk-settings.mjs` and new cases in `test-kiosk-rules.mjs`. Add both to the frontend `test` script.

**Interfaces:**
- Produces `parseRuntimeSettings`, `defaultRuntime`, `KioskStatus`, `AWAKE_STATES`, `CAMERA_STATES`, `isAuthFailure` and `nextConfirm`.

- [ ] **Step 1: Write the failing tests.**
  - `parseRuntimeSettings({})` deep-equals `defaultRuntime` with `screenOffMs: 300000`.
  - `{ ai_scan_interval: 'junk' }` gives `scanIntervalMs: 800`.
  - `{ ai_model: 'tiny_face' }` gives `useTinyDetector: true`.
  - `{ ai_auto_retry: '-2' }` gives `autoRetry: 0`.
  - `{ ai_multiface_alert: 'false' }` gives `multifaceAlert: false`.
  - `nextConfirm(null, 'A', 0, 800)` gives `{ count 1, confirmed false }`.
  - Then `('A', 1000)` gives `{ count 2, confirmed true }`.
  - A pending `A` at 0 with `('A', 3801, 800)` gives `count 1`: the window is 3800.
  - A pending `A` with label `'B'` gives `count 1`.
  - `isAuthFailure({ status: 401 })` is true, and `{ status: 500 }` is false.
- [ ] **Step 2: Run the tests and confirm they fail.** Expected: a missing module or a missing export.
- [ ] **Step 3: Implement and wire up.** Move the code, make the scan loop use `nextConfirm`, and point `KioskPage.tsx` at the new exports.
- [ ] **Step 4: Verify.** `npm test` passes, and `tsc` and the build are clean.
- [ ] **Step 5: Commit.** Message: "Extract kiosk settings, statuses and match confirmation".

### Task 3: Recording and syncing punches, with dependencies passed in

**Files:**
- Create `frontend/src/modules/kiosk/punch.ts`, with no React and no API import; dependencies are passed in:

```ts
export type PunchDeps = {
  post(p: PunchPayload): Promise<any>;            // logAttendance
  enqueue(e: QueuedPunch): Promise<unknown>;       // enqueueOfflinePunch
  isOnline(): boolean;
  wait(ms: number): Promise<void>;
};
export type PunchPayload = { employeeCode: string; eventType: 'auto'; method: 'face'; confidence: number; clientEventId: string; occurredAt: string };
export type PunchOutcome =
  | { kind: 'success'; workerName?: string; message: 'Checked in' | 'Checked out' }
  | { kind: 'duplicate'; workerName?: string }
  | { kind: 'offline'; workerName?: string }            // queued on device (or server said queued)
  | { kind: 'auth' }                                    // caller forces re-pair
  | { kind: 'failed'; message: string };
export async function postWithRetry(p: PunchPayload, retries: number, deps: PunchDeps): Promise<any>;
export async function recordPunch(p: PunchPayload, displayName: string, opts: { retries: number; offlineMode: boolean }, deps: PunchDeps): Promise<PunchOutcome>;
export async function syncQueue(deps: { getQueued(): Promise<Q[]>; bulkSync(events: unknown[]): Promise<{ results: { clientEventId?: string; status: string }[] }>; remove(ids: string[]): Promise<void>; isOnline(): boolean }): Promise<{ removed: number } | { auth: true } | { skipped: true }>;
```

- The logic is copied exactly from today's `postAttendanceWithRetry`, the punch branch of `scanOnce` (lines ~656–735) and `syncOfflineQueue`. `KioskPage.tsx` turns a `PunchOutcome` into the same status and message calls as today.
- Test: `frontend/scripts/test-kiosk-punch.mjs`, added to the frontend `test` script.

- [ ] **Step 1: Write the failing tests** with fake deps.
  - **Online success:** an `eventType: 'checked-in'` result gives `success` with "Checked in".
  - **Duplicate:** `syncStatus: 'duplicate'` gives `duplicate`.
  - **Server queued:** `response.queued: true` gives `offline`.
  - **Retries:** with `retries: 2`, two failures then a success make 3 calls, waiting 400 ms and then 800 ms.
  - **Auth:** a 401 makes 1 call and gives `auth`.
  - **Navigator offline:** with `offlineMode` on, the punch is enqueued and gives `offline` without posting. With `offlineMode` off, it posts as normal.
  - **Error with `offlineMode`:** the punch is enqueued and gives `offline`.
  - **Error without `offlineMode`:** it gives `failed` with the error message.
  - **`syncQueue`:** a merged or skipped result removes those ids; an error result keeps them; a 401 gives `{ auth: true }`; offline gives `{ skipped: true }`.
- [ ] **Step 2: Run the tests and confirm they fail.**
- [ ] **Step 3: Implement `punch.ts`, and make `KioskPage.tsx` use it.** Keep the `run !== scanRunRef.current` guard in the page, after `await recordPunch(...)` returns and before any status is set.
- [ ] **Step 4: Verify.** `npm test` passes, and `tsc` and the build are clean.
- [ ] **Step 5: Commit.** Message: "Extract kiosk punch recording and offline sync".

### Task 4: Face engine wrapper

**Files:**
- Create `frontend/src/modules/kiosk/faceEngine.ts`, moved out of `KioskPage.tsx`:
  - `loadModels(useTiny: boolean): Promise<void>`;
  - `buildMatcher(descriptors, threshold): { matcher: faceapi.FaceMatcher; names: Map<string, string> }`;
  - `detect(video: HTMLVideoElement, rt: Pick<KioskRuntimeSettings, 'useTinyDetector' | 'multifaceAlert'>): Promise<DetectResult>`;
  - `DetectResult` is the union `runDetect` returns today: `none`, `quality`, `multiface` or `match`.
- It imports `face-api.js` and `../../app/utils/faceQuality`. It has no unit test, because face-api cannot run in Node. Task 6's browser check covers it.

- [ ] **Step 1: Move the code, and update `KioskPage.tsx`** to use `faceEngine`, keeping `faceMatcherRef` and `nameByCodeRef` filled from the result.
- [ ] **Step 2: Verify.** `npm test` passes, and `tsc` and the build are clean.
- [ ] **Step 3: Commit.** Message: "Extract kiosk face engine".

### Task 5: Camera and sleep hooks

**Files:**
- Create `frontend/src/modules/kiosk/useCamera.ts`:

```ts
export function useCamera(opts: {
  videoRef: React.RefObject<HTMLVideoElement>;
  statusRef: React.MutableRefObject<KioskStatus>;
  getCameraRes(): string;
  onStarted(): void;                    // page: set lastActivity, message, start scan loop
  onError(message: string): void;       // page: setStatus('error') + message
  beforeStop?(): void;                  // page: stop scan loop
}): { start(): Promise<void>; stop(): void };
```

  It holds `streamRef` and `cameraGenRef`, and the stale-start guard moves in unchanged from PR #5.

- Create `frontend/src/modules/kiosk/useSleep.ts`:

```ts
export function useSleep(opts: {
  status: KioskStatus;
  statusRef: React.MutableRefObject<KioskStatus>;
  getScreenOffMs(): number;
  stopCamera(): void;
  setAsleep(): void;                    // page: setCameraReady(false), setStatus('sleeping'), setMessage(...)
  setAwake(): void;                     // page: reset held/pending, setStatus('scanning'), 'Starting camera…', setCameraReady(true)
}): { goToSleep(): void; wake(): void; onSleepTap(e: React.PointerEvent<HTMLDivElement>): void; holdScreen(): void };
```

  It owns the wake lock, the screen-off timer, `lastTapRef`, the visibility effect, the release effect for screens outside the awake states, and the unmount release, all moved in unchanged.

- Modify `KioskPage.tsx` to use both hooks.

- [ ] **Step 1: Move the code into the hooks,** keeping every `statusRef.current = …` that is set immediately.
- [ ] **Step 2: Verify.** `npm test` passes, and `tsc` and the build are clean.
- [ ] **Step 3: Commit.** Message: "Extract kiosk camera and sleep hooks".

### Task 6: Screens, pairing and the slim page, then the regression check

**Files:**
- Create these files, moved out of `KioskPage.tsx` with their markup unchanged:
  - `frontend/src/modules/kiosk/components/KioskChrome.tsx`;
  - `components/PairingScreen.tsx`, containing the Google button effect, `loadGoogleScript` and `handleGoogleCredential`, which takes an `onPaired()` prop;
  - `components/StatusScreen.tsx` for `loading`, `error` and `empty_roster`;
  - `components/LiveStage.tsx` for the video, the footer, the sleep overlay and the feedback overlay. It forwards the `videoRef`.
- Modify `KioskPage.tsx`: rename its export to `KioskPage`, and update `index.ts` to `export { KioskPage as KioskMode }`, so `App.tsx` stays unchanged. Target about 350 lines.
- Modify `docs/MODULES.md`: mark step 1 as done and list the kiosk files.

- [ ] **Step 1: Split the screens and slim the page.**
- [ ] **Step 2: Verify the build.**
  - `npm test` passes, `tsc` gives no output, and the build succeeds.
  - `wc -l frontend/src/modules/kiosk/*.ts* frontend/src/modules/kiosk/components/*.tsx` shows no file over 400 lines.
- [ ] **Step 3: Run the regression check** in the browser pane against the scratch backend and Vite, with `kiosk_idle_timeout` set to 5, a stubbed `getUserMedia` (canvas stream with a live-track counter) and a stubbed `navigator.wakeLock` (held counter). The same checks as PR #5 must pass:
  1. **Scanning:** the stage label reads "Face the camera".
  2. **Sleep:** after more than 5 s, the sleep overlay covers the whole screen and the live tracks drop to 0.
  3. **Taps:** a single tap and far-apart taps leave the kiosk asleep, and 4 rapid taps open exactly 1 stream.
  4. **Hidden tab:** hiding it puts the kiosk to sleep, and showing it keeps it asleep.
  5. **Camera start:** hiding the tab during a 1.5 s camera start leaves 0 live tracks, and a double wake during a slow start leaves exactly 1.
  6. **Errors and pairing:** a camera error releases the wake lock (held 0). Clearing `fams_kiosk_token` and reloading shows the pairing screen.
- [ ] **Step 4: Commit.** Message: "Split kiosk screens and slim the kiosk page".
