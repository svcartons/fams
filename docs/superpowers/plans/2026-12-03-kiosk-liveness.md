# Kiosk Live Check and Punch Photo Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** before recording a punch, the kiosk makes the worker follow a random blink-and-turn challenge. Every punch, and every refused punch, stores an encrypted photo for 60 days. Suspicious punches still count, but are flagged for a supervisor to accept or reject.

**Architecture:**
- The challenge logic is a pure tracker in `liveness.ts`, fed 68-point landmarks from a fast scan loop in `useChallenge.ts`.
- The backend stores photos in a new `PunchSnapshot` table, encrypted with the existing biometric key, and works out the flag reasons with a pure helper.
- A new `/api/review` router and a **Punch review** page handle accept and reject.
- The maintenance job expires photos.

**Tech Stack:**
- React 18 + TypeScript (Vite) and face-api.js.
- Express + Prisma 5 + PostgreSQL 15.
- Node 22.18+ test scripts, run through `npm test` in each package.

**Spec:** `docs/superpowers/specs/2026-12-03-kiosk-liveness-design.md` (approved; its "Decisions settled during review" section is binding).

## Lean scope and module layout (updated 2026-12-03; this section wins over older wording)

- **Cut:** the photo search (`GET /photos`, "Find photos"), offline logging of refused punches (no `refused` queue entry, no `type: 'refused'` in bulk-sync), and the "Earlier punch" reference photo.
- **Kiosk code** lives in `frontend/src/modules/kiosk/`. Tested files import each other with `.ts` extensions and must not import React, face-api or `@/`.
- **Backend punch code** lives in `backend/src/modules/punches/` (`rules.ts`, `photos.ts`, `jobs.ts`, `index.ts`) and `backend/src/modules/review/` (`routes.ts`, `service.ts`, `index.ts`). The existing recording logic stays in `routes/attendance.ts`; moving it is still MODULES.md step 2.
- **Review page** lives in `frontend/src/modules/review/` (`pages/PunchReview.tsx`, `api.ts`, `index.ts`).
- Other modules import these only through `index.ts`.

## Global Constraints

- **Challenge:** N blinks, with N random from 1 to 5 and exact (a blink past N fails). Then two turns, each randomly `left` or `right`, from the worker's own point of view. The whole challenge must finish within 15 000 ms.
- **Failures:** three failed attempts in a row refuse the punch. That worker then waits 30 s. Webhook alerts are limited to 1 per worker per 10 minutes, and every failure is written to the audit log.
- **Counter reset:** the counter starts again when the face is gone for more than 3 s, or a different worker is recognised.
- **Photos:**
  - JPEG, 320 px wide, quality 0.7, sent as a `data:image/jpeg;base64,` string; the server refuses anything over 200 000 characters.
  - Stored with `encryptBiometric`.
  - Kept for `snapshot_retention_days` (default `'60'`).
- **Flag reasons:** `retried` when `livenessAttempts > 1`, and `borderline` when `matchDistance > threshold - 0.05`. "Live check off" is recorded, never flagged.
- **Review rules:**
  - Flagged punches count at once ("count, then review").
  - Reject deletes the event and keeps the photo as `kind: 'rejected'`.
  - A pending punch whose photo expires is auto-accepted, with the audit note `accepted: photo expired unreviewed`.
- **Offline:** the queue syncs in batches of at most 10 events. When the store is near full, the oldest queued photos are dropped first, never the punches.
- **New settings:** `ai_liveness_enabled: 'true'`, `notif_spoof_attempt: 'true'` and `snapshot_retention_days: '60'`.
- **Review access:** admin and supervisor roles only.
- **No new runtime dependencies.**

## Review Focus

1. **A worker who keeps blinking without stopping, or a looping video,** must fail on the extra blink, not pass once the count is reached. Task 1 test `extra blink fails`.
2. **Two people swap in front of the camera mid-challenge,** so the face box jumps or a second face appears. The attempt must fail, not pass for the first person. Task 1 test `face jump fails` and Task 6 Step 3.
3. **A large offline backlog**, for example 60 punches with photos, must sync in batches and clear fully. One rejected batch must not block the rest. Task 5 test `batches of 10`.
4. **Rejecting a punch whose photo has already expired** must still delete the event and write the audit entry without crashing. Task 4 test.
5. **A borderline check using an old threshold from an offline kiosk** must use the threshold the kiosk sent, not the server's current one. Task 2 test `uses sent threshold`.

---

### Task 1: Liveness tracker (pure)

**Files:**
- Create: `frontend/src/modules/kiosk/liveness.ts`
- Test: `frontend/scripts/test-liveness.mjs`, and add it to the frontend `test` script

**Interfaces:**
- Produces:

```ts
export type Turn = 'left' | 'right';
export type Challenge = { blinks: number; turns: [Turn, Turn] };
export function makeChallenge(rand?: () => number): Challenge;          // blinks 1..5, turns random
export type Pt = { x: number; y: number };
export function eyeAspectRatio(points: Pt[]): number;                   // mean EAR of points 36–41 and 42–47
export function yawOffset(points: Pt[], mirrored: boolean): number;     // (nose30.x - eyeMidX)/eyeDist, sign = worker's right positive
export type Frame = { t: number; faces: number; points?: Pt[]; box?: { x: number; y: number; width: number; height: number } };
export type LivenessState =
  | { status: 'running'; step: 'baseline' | 'blink' | 'turn1' | 'turn2'; blinksSeen: number }
  | { status: 'passed' }
  | { status: 'failed'; reason: 'timeout' | 'extra_blink' | 'wrong_turn' | 'face_lost' | 'face_jump' | 'multiple_faces' };
export function createLivenessTracker(c: Challenge, opts?: { mirrored?: boolean; timeoutMs?: number }): { update(f: Frame): LivenessState };
```

- Constants, exported for tuning:
  - `BLINK_CLOSE = 0.7` and `BLINK_OPEN = 0.85`, as ratios of the baseline EAR;
  - `BASELINE_MS = 500`, `SETTLE_MS = 800` and `TURN_MIN = 0.18`, a change from the baseline yaw;
  - `CENTRE_MAX = 0.08`, how close to the baseline yaw the head must come back between turns;
  - `FACE_LOST_MS = 1000`, `JUMP_RATIO = 0.5` and `TIMEOUT_MS = 15000`.

- [ ] **Step 1: Write the failing test.** Build synthetic frames with a helper `face(t, {ear, yaw, x})` that makes 68 points with the given EAR and yaw. Tests:
  - `makeChallenge` with a fixed `rand` returns `blinks` between 1 and 5 and two turns from `['left', 'right']`. With `rand = () => 0` it gives `blinks: 1`, and with `rand = () => 0.999` it gives `blinks: 5`.
  - `eyeAspectRatio` is about 0.3 for open eyes and about 0.1 for closed ones; `yawOffset` flips its sign when `mirrored` is set.
  - `passes`: baseline frames for 600 ms, then 2 blinks (EAR 0.3→0.1→0.3), then 800 ms settle, then a left turn, centre, right turn. The tracker ends `passed` for `{blinks: 2, turns: ['left', 'right']}`.
  - `extra blink fails`: 3 blinks when 2 are asked gives `failed/extra_blink`.
  - `wrong turn fails`: turning right when left is asked gives `failed/wrong_turn`.
  - `timeout`: no blinks for 15 001 ms gives `failed/timeout`.
  - `face lost`: no face for 1 001 ms gives `failed/face_lost`, but a 900 ms gap does not.
  - `face jump fails`: the box centre moves more than 0.5 × the box width between frames.
  - `multiple faces`: `faces: 2` gives `failed/multiple_faces`.
- [ ] **Step 2: Run the tests and confirm they fail.** Run `cd frontend && node scripts/test-liveness.mjs`. Expected: `ERR_MODULE_NOT_FOUND`.
- [ ] **Step 3: Implement `liveness.ts`** to the Interfaces above. The tracker is a small state machine:
  - The baseline EAR and yaw are the mean over the first `BASELINE_MS`.
  - A blink counts when EAR goes below `BLINK_CLOSE × base` and later back above `BLINK_OPEN × base`.
  - The turn steps measure `yaw - baseYaw`. Between turn 1 and turn 2, the head must come back within `CENTRE_MAX`.
- [ ] **Step 4: Run the tests and confirm they pass.** `npm test` prints `liveness checks passed`.
- [ ] **Step 5: Commit.** Message: "Add kiosk liveness tracker".

### Task 2: Schema, settings and review rules (backend)

**Files:**
- Modify: `backend/prisma/schema.prisma`
  - `AttendanceEvent` gets `reviewStatus String @default("none")`, `reviewReasons String?` and `livenessAttempts Int?`, plus `snapshot PunchSnapshot?`.
  - New model `PunchSnapshot` with these fields:
    - `id String @id @default(cuid())`;
    - `eventId String? @unique`, related to `AttendanceEvent` with `onDelete: SetNull`;
    - `workerId String`, `kind String`, `image String`, `deviceIp String?`;
    - `takenAt DateTime` and `createdAt DateTime @default(now())`.
  - Indexes on `[workerId, takenAt]` and `[createdAt]`.
- Create: `backend/prisma/migrations/20261203000000_punch_review/migration.sql`, generated with `prisma migrate diff --from-schema-datasource ... --to-schema-datamodel ... --script` against the scratch database.
- Modify: `backend/src/utils/settingsDefaults.ts`, adding the three new keys.
- Create: `backend/src/modules/punches/rules.ts`
- Test: `backend/scripts/test-punch-review.mjs`, and add it to the backend `test` script

**Interfaces:**
- Produces:
  - `reviewReasons(i: { livenessAttempts?: number|null; matchDistance?: number|null; threshold?: number|null; livenessEnabled?: boolean|null }): string[]`. It returns a subset of `['retried', 'borderline']`, and `'liveness_off'` is never included.
  - `validSnapshot(s: unknown): string | null`. It returns the string when it starts with `data:image/jpeg;base64,` and is at most 200 000 characters long, and `null` otherwise.
  - `class AlertLimiter { allow(key: string, now?: number): boolean }`, allowing 1 per key per 10 minutes.

- [ ] **Step 1: Write the failing test** `test-punch-review.mjs`, against `dist/modules/punches/rules.js`:
  - `{livenessAttempts: 2}` gives `['retried']`;
  - `{matchDistance: 0.52, threshold: 0.55}` gives `['borderline']`, and `0.49` gives `[]`;
  - `uses sent threshold`: `{matchDistance: 0.42, threshold: 0.45}` gives `['borderline']`;
  - `{livenessEnabled: false}` gives `[]`;
  - `validSnapshot('data:image/png;base64,x')` and an oversize string both give `null`;
  - `AlertLimiter`: true, then false for 9 minutes, then true at 10 minutes, and keys are independent.
- [ ] **Step 2: Run it and confirm it fails.** Run `cd backend && npm test`. Expected: it fails because `dist/modules/punches/rules.js` does not exist.
- [ ] **Step 3: Implement `modules/punches/rules.ts` (exported through `index.ts`), then edit the schema and the defaults.** Generate the migration SQL against the scratch Postgres, and apply it with `npx prisma migrate deploy`.
- [ ] **Step 4: Verify.** `npm test` passes, `npx prisma validate` is clean, and `migrate deploy` applies on the scratch database.
- [ ] **Step 5: Commit.** Message: "Add punch snapshot schema and review rules".

### Task 3: Kiosk punch routes take photos and log refusals

**Files:**
- Modify: `backend/src/routes/attendance.ts`, in `POST /` (~line 107) and `POST /bulk-sync` (~line 259):
  - read the optional `snapshot`, `livenessAttempts`, `matchDistance`, `threshold` and `livenessEnabled`;
  - when an event is created, set `reviewStatus` to `'pending'` if `reviewReasons` is not empty, otherwise `'none'`; store `reviewReasons` joined with commas, and store `livenessAttempts`;
  - when `livenessEnabled === false`, store `reviewReasons: 'liveness_off'` with `reviewStatus 'none'`. This records the fact for information without flagging the punch;
  - save the photo with `savePunchPhoto(...)` from `modules/punches/photos.ts`, which creates a `PunchSnapshot` (`kind 'punch'`, `image: encryptBiometric(snapshot)`, `takenAt: occurredAt`, `deviceIp: getIp(req)`);
  - for duplicate, refused or skipped punches, store nothing (spec decision 4).
- Add to the same router: `POST /liveness-failed` with `{ employeeCode, reason, snapshot?, occurredAt? }`.
  - It is for the terminal role only.
  - It stores a `kind: 'refused'` snapshot when the snapshot is valid.
  - It calls `writeAuditLog({ action: 'LIVENESS_FAILED', target: employeeCode, details: JSON.stringify({ reason, snapshotId, occurredAt }), ipAddress })`.
  - It calls `sendWebhookNotification('notif_spoof_attempt', …)` only if `alertLimiter.allow(employeeCode)`.
  - It answers `{ ok: true }`.
- Modify: `backend/src/middleware/authMiddleware.ts`, adding `'POST /api/attendance/liveness-failed'` to `TERMINAL_ROUTES`.
- Modify: `backend/scripts/test-terminal-scope.mjs`, to expect that route to be allowed.
- Create: `backend/scripts/e2e-punch-review.mjs`. It is an end-to-end script against a running server and the scratch database, and is not part of `npm test`.

**Interfaces:**
- Consumes from Task 2: `reviewReasons`, `validSnapshot` and `AlertLimiter`.
- Produces the request fields the kiosk sends in Tasks 5–6:
  - `POST /api/attendance` body: `snapshot?: string`, `livenessAttempts?: number`, `matchDistance?: number`, `threshold?: number`, `livenessEnabled?: boolean`.
  - `POST /api/attendance/liveness-failed` body: `{ employeeCode: string; reason: string; snapshot?: string; occurredAt?: string }`.

- [ ] **Step 1: Write the failing tests.**
  - Update `test-terminal-scope.mjs`, and run `npm test`. Expected: it fails because the route is not yet allowed.
  - In the e2e script, with the kiosk token, check that:
    - a punch with a snapshot and `livenessAttempts: 2` gives a `PunchSnapshot` row whose `image` does not start with `data:`, because it is encrypted, plus an event with `reviewStatus 'pending'` and `reviewReasons 'retried'`;
    - a duplicate within 3 minutes stores no new snapshot;
    - `liveness-failed` twice creates 2 audit rows and 2 `refused` snapshots, but the webhook is called once. Point `notif_webhook_url` at a local echo server in the script.
- [ ] **Step 2: Implement the route changes.**
- [ ] **Step 3: Verify.** `npm test` passes, and `node scripts/e2e-punch-review.mjs` prints `punch review e2e passed`.
- [ ] **Step 4: Commit.** Message: "Store punch photos, flag suspicious punches and log refused punches".

### Task 4: Review API and photo expiry

**Files:**
- Create: `backend/src/modules/review/routes.ts` (logic in `service.ts`), mounted in `index.ts` as `app.use('/api/review', authenticateToken, authorizeRoles('admin', 'supervisor'), reviewRoutes)`:
  - `GET /` returns `{ pending: Array<{ eventId, workerId, workerName, employeeCode, timestamp, reasons: string[], snapshotId: string|null }>, refused: Array<{ snapshotId, employeeCode?, workerName?, takenAt }> }`, with refused entries from the last 7 days.
  - `GET /count` returns `{ pending: number }`.
  - `GET /snapshot/:id` returns `{ image }`, decrypted.
  - `GET /reference/:workerId` returns `{ image: string | null }`, from `Worker.avatarPhoto` only.
  - `POST /:eventId/accept` sets `reviewStatus 'accepted'` and writes the audit entry `REVIEW_ACCEPT`.
  - `POST /:eventId/reject` with `{ reason }` (required, non-empty):
    - in one transaction it sets the snapshot to `kind 'rejected'` with `eventId null`, then deletes the event;
    - it writes the audit entry `REVIEW_REJECT` with the details `{ employeeCode, timestamp, reason }`;
    - it emits the existing socket event used when attendance changes.
- Create: `backend/src/modules/punches/jobs.ts` with `enforceSnapshotRetention()`, called from the 15-minute job in `utils/maintenance.ts`. It:
  - finds snapshots older than `snapshot_retention_days`;
  - sets each linked event that is still `pending` to `accepted`, with the audit entry `accepted: photo expired unreviewed`;
  - then deletes the snapshots.
- Extend `backend/scripts/e2e-punch-review.mjs`.

**Interfaces:**
- Consumes from Task 3: snapshots and flagged events.
- Produces the API above, which Task 7 uses.

- [ ] **Step 1: Write the failing e2e checks.**
  - A supervisor sees the flagged punch, and `GET /count` gives 1.
  - The kiosk token gets 403 on `/api/review`.
  - `accept` clears the flag.
  - `reject` without a reason gives 400. With a reason, the event is gone and the snapshot becomes `rejected`.
  - `rejecting with expired photo`: delete the snapshot first, and reject still returns 200 and writes the audit entry.
  - Retention: backdate a snapshot by 61 days and run `enforceSnapshotRetention()`, imported from `dist`. The snapshot is gone and its pending event is now `accepted`.
  - Run the script and confirm it fails with 404 on `/api/review`.
- [ ] **Step 2: Implement the router, the mount and the retention job.**
- [ ] **Step 3: Verify.** Backend `npm test` and the e2e script both pass.
- [ ] **Step 4: Commit.** Message: "Add punch review API and photo expiry".

### Task 5: Offline queue: photos and batching

**Files:**
- Modify: `frontend/src/modules/kiosk/offlineQueue.ts`: `KioskQueuedEvent` and `enqueueOfflinePunch` carry `snapshot?`, `livenessAttempts?`, `matchDistance?`, `threshold?` and `livenessEnabled?`. The localStorage fallback calls `trimPhotos(queue, 3_000_000)` before it writes.
- Modify: `frontend/src/modules/kiosk/punch.ts`: `PunchPayload` and `QueuedPunch` carry the same fields, and `recordPunch` copies them into the queue. New pure exports `chunk<T>(items: T[], size: number): T[][]` and `trimPhotos<T extends { snapshot?: string }>(queue: T[], maxPhotoChars: number): T[]` (drops `snapshot` from the oldest entries until the total fits; keeps every entry). `syncQueue` sends `chunk(queued, 10)` one batch at a time, removes what each batch accepts, continues past a failed batch, and stops on an auth failure.
- Test: extend `frontend/scripts/test-kiosk-punch.mjs`.

- [ ] **Step 1: Write the failing tests.** `batches of 10`: 25 queued items give bulk calls of 10, 10 and 5; a failing second batch still removes the first and third; a 401 returns `{auth: true}` and sends nothing more. `trimPhotos` drops oldest-first, keeps every entry, and changes nothing once the total fits. A queued punch keeps its photo and flag fields.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: Verify.** `npm test` and the scratch `tsc --noEmit` pass.
- [ ] **Step 4: Commit.** Message: "Queue punch photos offline and sync in batches".

### Task 6: Challenge in the kiosk

**Files:**
- Modify: `frontend/src/modules/kiosk/rules.ts`: a new status `'challenge'`, in `AWAKE_STATES` and `CAMERA_STATES`.
- Modify: `frontend/src/modules/kiosk/settings.ts`: `livenessEnabled`, from `ai_liveness_enabled !== 'false'`, and `photoRetentionDays`.
- Create: `frontend/src/modules/kiosk/useChallenge.ts` (the 100 ms challenge loop, attempts, 30 s wait; a run counter discards late results, as `useScanLoop` does) and `components/ChallengeOverlay.tsx`.
- Modify: `useScanLoop.ts` (hand a confirmed match to the challenge), `faceEngine.ts` (landmark-only detection, snapshot capture), `KioskPage.tsx` (keep it at most 400 lines), `components/LiveStage.tsx`, `api.ts`.
- Modify: `frontend/src/styles/globals.css` and `frontend/src/api/client.ts` (`SystemSettings` gets the three new keys; new `reportLivenessFailed(body)`).
- Sleep, hidden tab, camera stop and re-pairing must cancel a running challenge.

**Interfaces:**
- Consumes from Task 1: `makeChallenge` and `createLivenessTracker`.
- Consumes from Task 3: the request fields.
- Consumes from Task 5: the queued photo fields.

- [ ] **Step 1: Start the challenge.** When the existing match fires and `livenessEnabled` is on, the kiosk:
  - goes to `'challenge'` and stores `challengeRef = { employeeCode, challenge: makeChallenge(), tracker, attempt }`;
  - runs a challenge loop every 100 ms with `detectAllFaces(...).withFaceLandmarks()`;
  - feeds each frame to `tracker.update`, with `mirrored: true` to match the CSS `scaleX(-1)`.
  
  With the live check off, punches go through as today, sending `livenessEnabled: false`.
- [ ] **Step 2: On `passed`.**
  - Run one `detectSingleFace().withFaceLandmarks().withFaceDescriptor()` and require the same `bestMatch.label`; otherwise the attempt fails with `face_jump`.
  - Capture the snapshot: draw the video onto a 320-px-wide canvas and call `toDataURL('image/jpeg', 0.7)`.
  - Post the punch with `snapshot`, `livenessAttempts: attempt`, `matchDistance`, `threshold` and `livenessEnabled: true`, through the existing online and offline path.
- [ ] **Step 3: On `failed`.**
  - If the attempt is below 3, show "Try again" for 1.5 s and start a new challenge.
  - At 3, the kiosk:
    - captures a snapshot;
    - calls `reportLivenessFailed`; if offline or the call fails, nothing is queued;
    - shows "Couldn't confirm. Please see your supervisor" for 4 s;
    - sets `refusedUntil[employeeCode] = now + 30 000`.
  - Matches for that worker before that time show "Please wait" and do not start a challenge.
  - **Counter reset:** when the face is gone for more than 3 s, or a different worker matches, the attempt resets to 1.
- [ ] **Step 4: UI.**
  - The prompt shows "Blink 3 times — 1 of 3", then a big arrow with "Turn your head left", then "…right".
  - A thin progress bar shows the 15 s limit.
  - A small footer line says "Punch photos are kept for {snapshot_retention_days} days".
- [ ] **Step 5: Verify.**
  - Run frontend `npm test`, `tsc --noEmit` and `npm run build`.
  - In the browser pane, with a stubbed camera and a stubbed `faceapi`, use a page hook to feed synthetic landmark frames:
    - a passing sequence posts one punch with a `snapshot`;
    - three failing sequences call `liveness-failed` once and show the refusal;
    - a match within 30 s shows "Please wait".
  - Real-face tuning happens on the user's tablet; say so in the PR.
- [ ] **Step 6: Commit.** Message: "Add blink and head-turn check to the kiosk".

### Task 7: Punch review page and settings

**Files:**
- Create: `frontend/src/modules/review/pages/PunchReview.tsx` (with `api.ts` and `index.ts`):
  - a list of pending punches, each with its snapshot next to the reference photo, its reasons, and Accept and Reject buttons (Reject needs a reason in a dialog);
  - a "Refused punches (7 days)" section;
  - it uses the existing card and table styles.
- Modify: `frontend/src/app/App.tsx` to add `<Route path="/review" element={<PunchReview />} />` in `ProtectedShell`, shown to admin and supervisor.
- Modify: `frontend/src/app/components/Navigation.tsx` to add a **Review** item with a badge from `GET /api/review/count`, polled like the corrections badge. It is hidden for HR.
- Modify: `frontend/src/api/client.ts` to add `getReviewQueue`, `getReviewCount`, `getSnapshot`, `getReferencePhoto`, `acceptPunch` and `rejectPunch`.
- Modify: `frontend/src/app/components/Settings.tsx`:
  - a **Require blink and head turn** toggle under AI & Kiosk;
  - a **Keep punch photos** number input (days) next to it;
  - a **Failed live check** toggle with the other alert toggles.
- Modify: `README.md`, for the kiosk live check, punch photos and the review page, and `docs/MODULES.md`, marking step 3.

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Verify.**
  - Run `tsc --noEmit` and `npm run build`.
  - In the browser pane, logged in as the seeded admin, against the e2e data: the badge shows the pending count, Accept removes the item, and Reject without a reason is blocked.
- [ ] **Step 3: Commit.** Message: "Add punch review page and live check settings".
