# Punches Module, Punching Rules and Lunch Button Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move punch recording into `backend/src/modules/punches`, apply the factory's punching rules to live and offline punches alike, and add a Lunch button to the kiosk.

**Architecture:** One pure function decides what a punch means from the worker's recent events; the live route, offline sync and correction approval all use it. Routes only parse and respond; `service.ts` does the database work under a per-worker lock. Hours stay in `utils/attendanceCalc.ts` (it belongs to the later payroll module).

**Tech Stack:** Express + Prisma 5 (PostgreSQL), TypeScript; React kiosk; tests are plain Node `.mjs` scripts.

**Spec:** `docs/superpowers/specs/2026-12-03-punches-module-design.md`

## Global Constraints

- Web addresses and the Prisma schema do not change. No new dependencies.
- Three PRs: Tasks 1–2 (move, behaviour unchanged), Tasks 3–8 (rules), Task 9 (Lunch). Each starts from `main` after the one before is merged. No push or PR without the user's go-ahead.
- No mention of Claude in PR bodies or commit messages (no co-author or "generated with" lines).
- Values: normal hours `10`, overtime threshold `10`; shift limit `16 h`; punch cooldown `3 min`; rejoin gap `2 h`; long shift `14 h`; long lunch `2 h`; old punch `1 h` online, `72 h` offline; Lunch selection `20 s`; rejected list kept `7 days`.
- Modules import each other only through `index.ts`. Pure files have no database access.
- Flagged punches still count in attendance and pay.
- Backend tests run against `dist/`: `cd backend && npm test`. End-to-end scripts need a throwaway PostgreSQL: `npm run build && DATABASE_URL=... JWT_SECRET=... node scripts/<name>.mjs`. Frontend: `cd frontend && npx tsc --noEmit && npm run build && npm test`. The repo's backend has no `node_modules`; run in a copy with dependencies installed.
- Times in tests are Indian time: `const t = (s) => new Date(s.replace(' ', 'T') + ':00+05:30')`.

## Review Focus

- A day worker forgets to check out and scans next morning within 16 h: it pays the long shift, so it must be flagged `long_shift` (Task 3).
- A day recorded as lunch-break then check-out with no return: only time up to lunch counts, and the day still reads complete (Task 4).
- Lunch tapped within 3 minutes of checking in: "already recorded", no lunch started (Task 5).
- Worker deactivated after punching offline: refused, and the audit entry holds the punch time (Task 5).
- A supervisor fixes a forgotten check-out: the flag clears by itself, so nobody has to press Reject, which would delete the check-in (Task 7).

---

## PR 1 — move, behaviour unchanged

### Task 1: Record today's behaviour

**Files:** Create `backend/scripts/e2e-punches.mjs`.

**Interfaces:** Produces the end-to-end script that Task 2 must pass unchanged and Task 5 edits. Reuse the server start, `call`, kiosk token and staff-JWT setup from `scripts/e2e-punch-review.mjs` (lines 1–60 and 105–107). Port `3012`.

- [ ] **Step 1: Write the script** with workers `P1` (active) and `P2` (`isActive: false`), asserting current behaviour:

| Request (kiosk token unless said) | Expected |
|---|---|
| `auto`, 60 min ago | 201 `checked-in` |
| `auto`, 59 min ago | 200, `syncStatus: 'duplicate'` |
| `auto`, 40 min ago | 201 `checked-out` |
| `checked-out`, 30 min ago | 400 `Worker is already checked-out today` |
| unknown employee | 404 `Worker not found` |
| `eventType: 'nap'` | 400 |
| `occurredAt` 10 min ahead | 400 |
| `method: 'manual'` | 403 |
| same `clientEventId` twice | second 200 `duplicate` |
| `GET /attendance/live` (admin) | P1 status equals the last punch |
| bulk-sync: valid, same `clientEventId`, unknown worker | `merged`, `skipped`, `failed` |
| bulk-sync: explicit `checked-in` twice, 5 min apart | both `merged` — mark `// QUIRK` |
| `auto` for `P2` | 201 — mark `// QUIRK` |

If a day boundary would split the times, the script picks a base time inside today's Indian date (noon, or "now" when earlier punches still fall today) so it passes at any hour. Dates in the future are not allowed, so before 02:00 IST use yesterday noon and skip the live assertion.

- [ ] **Step 2: Run** `node scripts/e2e-punches.mjs` after a build. Expected: `punches e2e passed`. A failing row means the table is wrong: correct the script, not the app.
- [ ] **Step 3: Commit** `test: record current punch behaviour end to end`

### Task 2: Move punch logic into the module

**Files:**
- Create in `backend/src/modules/punches/`: `workDate.ts`, `rollover.ts`, `punchRules.ts`, `service.ts`, `routes.ts`
- Modify: `modules/punches/index.ts`, `modules/punches/jobs.ts`, `src/index.ts`, `utils/maintenance.ts`, `utils/salaryPeriod.ts`, `routes/{workers,corrections,dashboard,report,settings}.ts`, `scripts/test-punch-rules.mjs`, `docs/MODULES.md`
- Delete: `routes/attendance.ts`, `utils/punchRules.ts`, `utils/workDate.ts`

**Interfaces — Produces:**
- `workDate.ts` (pure): `computeWorkDate`, `workDateToUtcRange`, `resolveAutoEventType`, `statusFromTodayEvents`, `type AttendanceEventLite`
- `rollover.ts`: `useMidnightRollover`, `clearWorkDateCache`, `getWorkDateForTimestamp`, `getTodayWorkDate`
- `punchRules.ts` (pure): `AUTO_PUNCH_COOLDOWN_MS`, `resolveAutoPunch` (signature unchanged)
- `service.ts`:
  - `findRecentPunch(workerId: string, at: Date)`
  - `logPunch(body: any, actor: PunchActor): Promise<{ status: number; body: object }>`
  - `syncPunches(events: any[], actor: PunchActor): Promise<{ merged: number; skipped: number; failed: number; total: number; results: SyncResult[] }>`
  - `liveStatus(now?: Date)`
  - `type PunchActor = { id?: string; username?: string; role: string; ipAddress: string }`
- `jobs.ts` adds `checkMissedPunches()`
- `index.ts` exports all of the above that other files use, plus `punchRoutes`

- [ ] **Step 1:** Point `test-punch-rules.mjs` at `../dist/modules/punches/punchRules.js`. Run `npm test`. Expected: FAIL, cannot find module.
- [ ] **Step 2:** Move the code as it is. Validation that needs no database may stay in `routes.ts`; every status code, message, audit text and socket event stays identical. No rule changes, including the QUIRK rows.
- [ ] **Step 3:** Run `npm test`, `e2e-punches.mjs`, `e2e-punch-review.mjs`. Expected: all pass, with `e2e-punches.mjs` unedited. `grep -rn "utils/workDate\|utils/punchRules\|routes/attendance" backend/src backend/scripts` prints nothing.
- [ ] **Step 4:** In `docs/MODULES.md` mark step 2 done and list the files. Commit `refactor: move punch recording into the punches module`

---

## PR 2 — punching rules

### Task 3: Decide what a punch means

**Files:** Modify `modules/punches/punchRules.ts`; rewrite `scripts/test-punch-rules.mjs`.

**Interfaces — Produces:**

```ts
export const MAX_SHIFT_MS, REJOIN_GAP_MS, LONG_SHIFT_MS, LONG_LUNCH_MS: number;
export type PunchType = 'checked-in' | 'checked-out' | 'tea-break' | 'lunch-break';
export type OpenShift = { workDate: string; startedAt: Date; last: AttendanceEventLite; lunchStartedAt: Date | null; lunches: number };
export function openShift(events: AttendanceEventLite[], at: Date): OpenShift | null; // events ascending, none after `at`
export type PunchDecision =
  | { ok: true; eventType: PunchType; workDate: string; flags: string[]; lunch: 'started' | 'ended' | null }
  | { ok: false; error: string };
export function decidePunch(input: {
  requested: PunchType | 'auto'; events: AttendanceEventLite[]; at: Date; workDate: string;
  shift: { startTime: string; endTime: string } | null;
}): PunchDecision;
```

`resolveAutoPunch` and `resolveAutoEventType` are removed once Task 5 no longer calls them.

**Rules the tests do not fully fix:** a shift opens at a check-in when none is open, or when the open one is older than `MAX_SHIFT_MS`; a check-in during lunch or after a tea-break resumes it; `auto` on an open shift means check-in if on lunch or the last event is a tea-break, else check-out; the work date is the open shift's. A named type is refused when it repeats the state: `checked-in` on an open shift that is not on lunch or tea, `checked-out` with no open shift after a check-out, `tea-break` straight after a tea-break. A night worker (`endTime < startTime`) with no open shift rejoins the previous date when the last event is a check-out from an earlier work date, at most `REJOIN_GAP_MS` ago, and that shift started within `MAX_SHIFT_MS`.

- [ ] **Step 1: Write the failing tests.** Helper `ev(type, 'YYYY-MM-DD HH:mm', workDate?)`; `run(events, when, requested = 'auto', shift = day)` passing the date part of `when` as `workDate`; `day = {startTime:'09:00',endTime:'18:00'}`, `night = {startTime:'20:00',endTime:'06:00'}`.

```js
const ok = (eventType, workDate, flags = [], lunch = null) => ({ ok: true, eventType, workDate, flags, lunch });
const in9 = ev('checked-in', '2026-12-03 09:00');
const out6 = ev('checked-out', '2026-12-03 18:00');
const lunch1 = ev('lunch-break', '2026-12-03 13:00');
const back = ev('checked-in', '2026-12-03 13:40', '2026-12-03');

assert.deepEqual(run([], '2026-12-03 09:00'), ok('checked-in', '2026-12-03'));
assert.deepEqual(run([in9], '2026-12-03 18:00'), ok('checked-out', '2026-12-03'));
// Day worker leaving after midnight closes the day the shift started
assert.deepEqual(run([ev('checked-in', '2026-12-03 12:00')], '2026-12-04 00:00'), ok('checked-out', '2026-12-03'));
// Exactly 16 hours is still a check-out (flagged long); a minute more is a new shift
assert.deepEqual(run([in9], '2026-12-04 01:00'), ok('checked-out', '2026-12-03', ['long_shift']));
assert.deepEqual(run([in9], '2026-12-04 01:01'), ok('checked-in', '2026-12-04'));
// Forgot to check out, back early next morning
assert.deepEqual(run([ev('checked-in', '2026-12-03 18:00')], '2026-12-04 08:30'), ok('checked-out', '2026-12-03', ['long_shift']));
assert.deepEqual(run([in9], '2026-12-03 23:00'), ok('checked-out', '2026-12-03'));
// Lunch
assert.deepEqual(run([in9], '2026-12-03 13:00', 'lunch-break'), ok('lunch-break', '2026-12-03', [], 'started'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 13:40'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 13:40', 'lunch-break'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 15:01'), ok('checked-in', '2026-12-03', ['long_lunch'], 'ended'));
assert.deepEqual(run([in9, lunch1], '2026-12-03 15:00'), ok('checked-in', '2026-12-03', [], 'ended'));
assert.deepEqual(run([in9, lunch1, back], '2026-12-03 16:00', 'lunch-break'), ok('lunch-break', '2026-12-03', ['second_lunch'], 'started'));
assert.deepEqual(run([in9, lunch1, back], '2026-12-03 18:00'), ok('checked-out', '2026-12-03'));
assert.deepEqual(run([], '2026-12-03 13:00', 'lunch-break'), { ok: false, error: 'Check in before starting lunch' });
// Tea break (entered by hand or another client) is resumed by the next scan
assert.deepEqual(run([in9, ev('tea-break', '2026-12-03 11:00')], '2026-12-03 11:10'), ok('checked-in', '2026-12-03'));
// Repeats
assert.deepEqual(run([in9], '2026-12-03 10:00', 'checked-in'), { ok: false, error: 'Worker is already checked-in' });
assert.deepEqual(run([in9, out6], '2026-12-03 19:00', 'checked-out'), { ok: false, error: 'Worker is already checked-out' });
// Night worker steps out after midnight
const n = [ev('checked-in', '2026-12-03 20:00'), ev('checked-out', '2026-12-04 01:00', '2026-12-03')];
assert.deepEqual(run(n, '2026-12-04 01:30', 'auto', night), ok('checked-in', '2026-12-03'));
assert.deepEqual(run(n, '2026-12-04 03:01', 'auto', night), ok('checked-in', '2026-12-04'));
assert.deepEqual(run(n, '2026-12-04 01:30', 'auto', day), ok('checked-in', '2026-12-04'));
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL, `decidePunch is not a function`.
- [ ] **Step 3:** Implement. Run `npx tsc && node scripts/test-punch-rules.mjs`. Expected: PASS.
- [ ] **Step 4:** Commit `feat: one rule for what a punch means`

### Task 4: Hours and pay

**Files:** Modify `utils/attendanceCalc.ts`, `utils/settingsDefaults.ts`, `utils/payrollRules.ts` (fallbacks), `routes/report.ts` (`/daily`), `modules/punches/service.ts` (overtime alert), `frontend/src/app/components/Settings.tsx` (fallbacks `10`/`10`, wording); create `scripts/test-day-work.mjs` and add it to `npm test`.

**Interfaces:** `computeDayWork(dayEvents, settings, capAtNow)` keeps its signature. `settings.deductBreaks` now means "do not pay actual lunch time"; the two duration fields are no longer read and are removed from `BreakSettings` and its callers.

- [ ] **Step 1: Write the failing tests** (`h(...)` returns `workedHours`; `on = {deductBreaks:true}`):

```js
assert.equal(h([in('09:00'), out('18:00')], on), 9);
assert.equal(h([in('09:00'), lunch('13:00'), in('13:47'), out('18:00')], on), 8.22);
assert.equal(h([in('09:00'), lunch('13:00'), in('13:47'), out('18:00')], { deductBreaks: false }), 9);
assert.equal(h([in('09:00'), tea('11:00'), out('18:00')], on), 9);              // tea is paid
assert.equal(h([in('09:00'), lunch('13:00')], on), 4);                         // never came back
assert.equal(computeDayWork([in('09:00'), lunch('13:00')], on).status, 'incomplete');
assert.equal(h([in('09:00'), lunch('13:00'), out('18:00')], on), 4);           // no return recorded
assert.equal(computeDayWork([in('09:00'), lunch('13:00'), out('18:00')], on).status, 'complete');
assert.deepEqual(splitRegularAndOvertime(12, 10, 10), { regularHours: 10, overtimeHours: 2 });
assert.equal(SETTINGS_DEFAULTS.standardWorkHours, '10');
assert.equal(SETTINGS_DEFAULTS.overtimeThreshold, '10');
const ps = buildPayrollSettings({});
assert.equal(computeDailyPayFromSplit(10, 2, '2026-12-03', { dailyWage: 500, overtimeRate: 80 }, ps).gross, 660);
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL on the 8.22 assertion.
- [ ] **Step 3:** Implement: a paid segment opens at a check-in and closes at a check-out, or at a lunch-break when `deductBreaks`. In `/daily`, remove the clipping to the work day's time range; `totalPresence` is first check-in to check-out of each shift, `netWork` comes from `computeDayWork`, the lunch column shows `HH:mm (Nm)` with the real length (`HH:mm` alone if not ended), tea shows the time only. The overtime alert uses `computeDayWork` hours against `overtimeThreshold` (fallback `10`). In Settings, remove the two break-duration inputs and rename the toggle "Don't pay lunch time" with the text "Time between Lunch and the return scan is left out of pay. Tea breaks are always paid."
- [ ] **Step 4:** Run backend `npm test` and the frontend checks. Expected: PASS.
- [ ] **Step 5:** Commit `feat: pay actual lunch time, paid tea, 10 hour day`

### Task 5: Apply the rules to live and offline punches

**Files:** Modify `modules/punches/{service,routes,rules,punchRules,workDate}.ts`, `scripts/{e2e-punches,test-punch-review}.mjs`.

**Interfaces:**
- Consumes `decidePunch` (Task 3).
- `rules.ts` produces `mergeReview(fields: ReturnType<typeof reviewFields> | {}, extra: string[])` returning the same three review columns, `pending` if anything flags; `oldPunchFlags(at: Date, receivedAt: Date, offline: boolean): string[]`.
- `service.ts`: `withWorkerLock<T>(workerId: string, fn: (tx: Prisma.TransactionClient) => Promise<T>)` using `SELECT pg_advisory_xact_lock(hashtext(workerId))` inside `prisma.$transaction`.
- Live responses: 201 body gains `lunch`; refusal 400 `{error}`; deactivated **409** `{error: 'Worker is deactivated'}` (never 403: the kiosk treats that as a revoked token).
- Bulk results gain status `'rejected'` and the summary a `rejected` count. `rejected` = missing fields, bad type, time or confidence, unknown or deactivated worker, refused by `decidePunch`. `failed` = unexpected error only.
- Every refusal and rejection writes audit action `PUNCH_REFUSED`, target employee code, details `{reason, occurredAt}`.

- [ ] **Step 1: Failing unit tests** in `test-punch-review.mjs`:

```js
assert.deepEqual(mergeReview({}, []), { reviewStatus: 'none', reviewReasons: null, livenessAttempts: null });
assert.deepEqual(mergeReview(reviewFields({ livenessAttempts: 2 }), ['long_shift']), { reviewStatus: 'pending', reviewReasons: 'retried,long_shift', livenessAttempts: 2 });
const now = new Date('2026-12-03T12:00:00Z'), ago = (h) => new Date(now - h * 3600000);
assert.deepEqual(oldPunchFlags(ago(0.9), now, false), []);
assert.deepEqual(oldPunchFlags(ago(1.1), now, false), ['old_time']);
assert.deepEqual(oldPunchFlags(ago(71), now, true), []);
assert.deepEqual(oldPunchFlags(ago(73), now, true), ['old_time']);
```

- [ ] **Step 2: Edit the end-to-end expectations.** Replace both QUIRK rows and add:
  - `auto` for P2 → 409, one `PUNCH_REFUSED`; bulk for P2 → `rejected`, audit details contain its `occurredAt`.
  - explicit `checked-in` twice 5 min apart in bulk → `merged`, `rejected`; unknown worker → `rejected`.
  - live repeat message becomes `Worker is already checked-out`.
  - two `auto` requests for a fresh worker sent with `Promise.all` → exactly one stored event.
  - check-in, then `lunch-break` 1 min later → `duplicate`, no lunch stored.
  - `lunch-break` 10 min later → 201 `lunch: 'started'`; `auto` 5 min after → `checked-in`, `lunch: 'ended'`.
  - bulk punch timed before an existing later punch → `merged`, `reviewReasons` contains `out_of_order`.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4:** Implement. Lookup of the recent punch, events of the 48 h up to the punch, decision and insert all run inside `withWorkerLock`; photo, audit, socket and alerts run after it. The cooldown applies to `auto` and `lunch-break`. Add `out_of_order` when the worker already has an event after this one within `MAX_SHIFT_MS`. Dashboard (non-terminal) punches get the decision flags too. Delete `resolveAutoPunch` and `resolveAutoEventType`.
- [ ] **Step 5:** Run `npm test` and both e2e scripts. Expected: PASS.
- [ ] **Step 6:** Commit `feat: same punch rules live and offline`

### Task 6: Open shifts: live status, missed alert, forgotten flag

**Files:** Modify `modules/punches/{punchRules,jobs,service,index}.ts`, `routes/{dashboard,workers}.ts`, `utils/maintenance.ts`, `scripts/{test-punch-rules,e2e-punches}.mjs`.

**Interfaces — Produces:**
- `currentStatus(events, now: Date, todayWorkDate: string)` → the `statusFromTodayEvents` union. Open shift: `lunch-break`, `tea-break` or `checked-in`; otherwise from today's events.
- `forgottenShifts<E extends AttendanceEventLite>(events: E[], now: Date): E[]` — the opening check-in of every shift not checked out within `MAX_SHIFT_MS`.
- `shiftEndAt(workDate: string, shift: {startTime: string; endTime: string}): Date` — Indian time, next day when overnight.
- `jobs.ts`: `flagForgottenCheckouts(now = new Date()): Promise<number>`.

- [ ] **Step 1: Failing tests:**

```js
const nightIn = ev('checked-in', '2026-12-03 20:00');
assert.equal(currentStatus([nightIn], t('2026-12-04 02:00'), '2026-12-04'), 'checked-in');
assert.equal(currentStatus([nightIn], t('2026-12-04 13:00'), '2026-12-04'), 'absent');
assert.equal(currentStatus([in9, lunch1], t('2026-12-03 13:10'), '2026-12-03'), 'lunch-break');
assert.deepEqual(forgottenShifts([in9], t('2026-12-04 01:00')), []);
assert.deepEqual(forgottenShifts([in9], t('2026-12-04 01:01')), [in9]);
assert.deepEqual(forgottenShifts([in9, lunch1], t('2026-12-05 00:00')), [in9]);
const next = ev('checked-in', '2026-12-04 09:00');
assert.deepEqual(forgottenShifts([in9, next], t('2026-12-04 10:00')), [in9]);
assert.deepEqual(forgottenShifts([in9, out6], t('2026-12-05 00:00')), []);
assert.equal(shiftEndAt('2026-12-03', day).toISOString(), t('2026-12-03 18:00').toISOString());
assert.equal(shiftEndAt('2026-12-03', night).toISOString(), t('2026-12-04 06:00').toISOString());
```

  e2e: a check-in 20 h old, `flagForgottenCheckouts()` → returns 1, event `pending`, reasons `no_checkout`; accept it, run again → 0.

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. The job reads the last 7 days of events for all workers, appends `no_checkout` and sets `pending` only where the reason is not already present. Run it from the 15-minute scheduler. `checkMissedPunches` alerts for workers with an open shift where `now > shiftEndAt(open.workDate, worker.shift)`, one message per shift name. `/live`, dashboard and worker detail use `currentStatus` over events of the last 48 h or today's date; day hours keep using today's events only.
- [ ] **Step 4:** Run `npm test` and e2e. Expected: PASS.
- [ ] **Step 5:** Commit `feat: flag forgotten check-outs and follow open shifts`

### Task 7: Manual corrections

**Files:** Modify `routes/corrections.ts`, `modules/punches/{punchRules,rules,service,index}.ts`, `scripts/{test-punch-rules,e2e-punches}.mjs`.

**Interfaces — Produces:**
- `placeCorrection(events: AttendanceEventLite[], add: { eventType: PunchType; timestamp: Date }, workDate: string): { ok: true; workDate: string } | { ok: false; error: string }` — `events` are all of the worker's events within 16 h either side.
- `withoutReason(reviewReasons: string | null, reason: string): { reviewReasons: string | null; reviewStatus: 'pending' | 'accepted' }`
- Service: `resolveForgottenFlag(workerId: string, at: Date): Promise<void>`

- [ ] **Step 1: Failing tests:**

```js
const add = (type, when) => ({ eventType: type, timestamp: t(when) });
assert.deepEqual(placeCorrection([in9], add('checked-out', '2026-12-04 00:30'), '2026-12-04'), { ok: true, workDate: '2026-12-03' });
assert.equal(placeCorrection([in9], add('checked-in', '2026-12-03 11:00'), '2026-12-03').error, 'Worker is already checked in at that time');
assert.equal(placeCorrection([in9], add('checked-in', '2026-12-03 08:00'), '2026-12-03').error, 'There is already a check-in right after that time');
assert.equal(placeCorrection([], add('checked-out', '2026-12-03 18:00'), '2026-12-03').error, 'There is no check-in before that time');
assert.equal(placeCorrection([in9, out6], add('checked-out', '2026-12-03 13:00'), '2026-12-03').error, 'There is already a check-out right after that time');
assert.equal(placeCorrection([in9, out6], add('lunch-break', '2026-12-03 13:00'), '2026-12-03').ok, true);
assert.deepEqual(withoutReason('no_checkout', 'no_checkout'), { reviewReasons: null, reviewStatus: 'accepted' });
assert.deepEqual(withoutReason('retried,no_checkout', 'no_checkout'), { reviewReasons: 'retried', reviewStatus: 'pending' });
```

  e2e: approving a check-out correction for the Task 6 stale shift (fresh worker) → 200, check-in no longer `pending`; approving a second check-in inside an open shift → 400 and the correction stays `pending`.

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement; approval calls `placeCorrection` before its transaction, uses its `workDate`, and after a check-out calls `resolveForgottenFlag`.
- [ ] **Step 4:** Run `npm test` and e2e. Expected: PASS. Commit `fix: corrections keep a day's punches in order`

### Task 8: Kiosk refusals and review labels

**Files:** Modify in `frontend/src/modules/kiosk/`: `punch.ts`, `rules.ts`, `offlineQueue.ts`, `useOfflineSync.ts`, `KioskPage.tsx`, `components/KioskChrome.tsx`; `frontend/src/api/client.ts` (result status), `modules/review/pages/PunchReview.tsx`, `frontend/scripts/{test-kiosk-punch,test-kiosk-rules}.mjs`.

**Interfaces — Produces:**
- `rules.ts`: `isRefusal(err: unknown): boolean` — status `400`, `404`, `409` or `422`.
- `syncQueue` deps gain `reject(items: { clientEventId: string; reason: string }[]): Promise<void>`; entries with `rejectedReason` are not sent.
- `offlineQueue.ts`: `KioskQueuedEvent.rejectedReason?: string`; `markRejected(items)` (drops the photo); `getRejected()` (and removes ones older than 7 days); `getPendingCount` excludes rejected.
- `useOfflineSync` also returns `rejected: KioskQueuedEvent[]`.

- [ ] **Step 1: Failing tests:**

```js
assert.deepEqual([400, 404, 409, 422].map((s) => isRefusal({ status: s })), [true, true, true, true]);
assert.deepEqual([401, 403, 408, 429, 500, undefined].map((s) => isRefusal({ status: s })), [false, false, false, false, false, false]);
t = deps({ responses: [err(409, 'Worker is deactivated'), { eventType: 'checked-in' }] });
assert.deepEqual(await recordPunch(payload, 'Ravi', opts({ retries: 3, offlineMode: true }), t.d), { kind: 'failed', message: 'Worker is deactivated' });
assert.equal(t.log.posts, 1);
assert.equal(t.log.queued.length, 0);
```

  and in the sync tests: results `merged` for `a`, `rejected` (reason `Worker not found`) for `b`, `failed` for `c` → removed `['a']`, rejected `[{clientEventId:'b', reason:'Worker not found'}]`; a queued entry carrying `rejectedReason` is not passed to `bulkSync`.

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. Chrome shows a badge "N not accepted"; tapping it lists name, time and reason with the line "Tell your supervisor". Review labels: `no_checkout` "Forgot to check out", `long_shift` "Shift over 14 hours", `long_lunch` "Lunch over 2 hours", `second_lunch` "Second lunch", `out_of_order` "Arrived out of order", `old_time` "Old punch time, check the tablet clock". A `no_checkout` card adds: "Add the check-out under Manual corrections; this clears the flag. Reject deletes the check-in."
- [ ] **Step 4:** Run frontend checks; in the browser, check the Punch review page and the kiosk badge (seed one rejected entry in IndexedDB). Expected: PASS, labels shown.
- [ ] **Step 5:** Commit `feat: show refused punches and new review reasons`

**PR 2 note for the user:** if Settings was ever saved on the live site, set Standard Daily Work Hours and Overtime Threshold to 10 there; saved values override the new defaults. Overtime pays only for workers with an overtime rate.

---

## PR 3 — Lunch button

### Task 9: Lunch on the kiosk

**Files:** Create `frontend/src/modules/kiosk/lunchMode.ts`, `frontend/scripts/test-lunch-mode.mjs` (add to `npm test`); modify `punch.ts`, `useVerifiedPunch.ts`, `KioskPage.tsx`, `components/LiveStage.tsx`, `styles/globals.css`, `README.md`, `scripts/test-kiosk-punch.mjs`.

**Interfaces:**
- `lunchMode.ts`: `LUNCH_SELECT_MS = 20_000`; `createLunchMode()` → `{ select(now: number): void; cancel(): void; selected(now: number): boolean; take(now: number): 'auto' | 'lunch-break' }`.
- `PunchPayload.eventType: 'auto' | 'lunch-break'`; the queued copy keeps it. Success messages add `'Lunch started'` and `'Lunch ended'`, from the response's `lunch`.

- [ ] **Step 1: Failing tests:**

```js
const m = createLunchMode();
assert.equal(m.take(0), 'auto');
m.select(0); assert.equal(m.selected(19_999), true); assert.equal(m.take(19_999), 'lunch-break');
assert.equal(m.take(20_000), 'auto');                 // used once
m.select(0); assert.equal(m.take(20_000), 'auto');    // expired
m.select(0); m.cancel(); assert.equal(m.take(1), 'auto');
// test-kiosk-punch.mjs
t = deps({ responses: [{ eventType: 'lunch-break', lunch: 'started' }] });
assert.equal((await recordPunch({ ...payload, eventType: 'lunch-break' }, 'Ravi', opts(), t.d)).message, 'Lunch started');
t = deps({ responses: [{ eventType: 'checked-in', lunch: 'ended' }] });
assert.equal((await recordPunch(payload, 'Ravi', opts(), t.d)).message, 'Lunch ended');
t = deps({ online: false });
await recordPunch({ ...payload, eventType: 'lunch-break' }, 'Ravi', opts({ offlineMode: true }), t.d);
assert.equal(t.log.queued[0].eventType, 'lunch-break');
```

- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement. While scanning, `LiveStage` shows a large **Lunch** button at the bottom; selected, it reads **Cancel lunch** and the stage label reads "Going to lunch: face the camera". Selecting calls `scan.resetHold()` and refreshes the activity time. The type is taken when the face is confirmed and restored if the live check asks for a retry. The selection is cancelled on sleep, on expiry and after the punch. The button must not trigger the sleep double-tap.
- [ ] **Step 4:** Run frontend checks; browser check at tablet size (768×1024) of both button states. The camera is blocked in the in-app browser, so ask the user to try check-in, Lunch, return and check-out on the real kiosk.
- [ ] **Step 5:** Commit `feat: lunch button on the kiosk`

---

## Shift-based change (added after the final review)

Tasks 10–12 replace the 16 hour / 10 hour rules built in Tasks 3–7, per the spec's "Change after review". They are committed on `feat/punches-lunch`; the rules and Lunch ship as one PR after PR 1.

**Constraints (override the earlier ones where they differ):**
- One additive migration: `AttendanceEvent.shiftStart String?`, `shiftEnd String?` ("HH:mm").
- No shift assigned (or unreadable times) = `09:00`–`17:00`. Legacy rows without times use the worker's current shift.
- A check-in belongs to the shift on date D when it falls in [start(D) − 6 h, start(D) + 18 h). It can be checked out up to and including start(D) + 21 h.
- `long_shift` over `16 h`; `long_lunch` over `2 h`; paid lunch = setting `lunchBreakDuration` (30), only lunch inside shift hours, one allowance per day; `deductBreaks=false` pays all lunch.
- Normal = time inside [start(D), end(D)]; the rest is overtime. Full normal time = full daily wage. `overtimeThreshold` (10) is only the long-day alert. `standardWorkHours` and `midnightAlgo` are removed.

**Review Focus:**
- A stray scan after check-out must not invert the following days (Task 10, multi-day chain).
- A night worker arriving after midnight, or leaving next morning, stays on the evening's date (Task 10).
- Changing a worker's shift does not re-price a past day (Task 11).
- A worker who never returns from lunch is not paid the lunch (Task 11).
- A live day in progress shows hours so far, including a night shift after midnight (Task 11).

### Task 10: Shift cycle punch rules

**Files:** Create `backend/src/utils/shiftTimes.ts`, `backend/prisma/migrations/20261203010000_punch_shift_times/migration.sql`; modify `schema.prisma`, `modules/punches/{punchRules,workDate,rollover,service,jobs,index}.ts`, `routes/{corrections,dashboard,workers,settings}.ts`, `scripts/{test-punch-rules,e2e-punches}.mjs`.

**Interfaces:**
- `shiftTimes.ts` (pure): `type ShiftTimes = {startTime; endTime}`; `DEFAULT_SHIFT`; `shiftTimes(shift?): ShiftTimes`; `eventShiftTimes(event, fallback?)`; `shiftDateFor(at, times): string`; `shiftStartAt(workDate, times)`, `shiftEndAt(workDate, times)`, `checkoutDeadline(workDate, times)`: Date.
- `openShift(events, at, shift?)`, `decidePunch({requested, events, at, shift})` → adds `shiftStart`, `shiftEnd` to the ok result; `currentStatus(events, now, today, shift?)`; `forgottenShifts(events, now, shift?)`; `placeCorrection(events, add, shift?)` → `{ok, workDate, shiftStart, shiftEnd}`.

- [ ] Step 1: rewrite `test-punch-rules.mjs` for the cycle, including a chain helper that feeds scans through `decidePunch` over several days (stray 18:04 scan then normal days). Run: FAIL.
- [ ] Step 2: implement `shiftTimes.ts` and the new rules; update callers, schema and migration; remove the midnight rollover setting.
- [ ] Step 3: update `e2e-punches.mjs` (forgotten shifts older than 27 h; correction on a fixed past day; stored shift times). Run unit and e2e: PASS.
- [ ] Step 4: commit `feat: punches follow the worker's shift cycle`.

### Task 11: Shift hours, overtime and paid lunch

**Files:** Modify `utils/{attendanceCalc,payrollRules,salaryPeriod,settingsDefaults}.ts`, `modules/punches/service.ts` (alert), `routes/{report,dashboard}.ts`, `scripts/test-day-work.mjs`, `scripts/e2e-punches.mjs`.

**Interfaces:**
- `computeDayWork(dayEvents, {deductBreaks, paidLunchMs, shift?}, now?)` → `{workedHours, regularHours, overtimeHours, status, hasCheckIn}`; counts an unfinished segment up to `now` only while the day can still be checked out.
- `splitRegularAndOvertime(workedHours, shiftHours)`; `computeDailyPayFromSplit(regular, overtime, date, worker, ps, shiftHours)`; `computeDailyPay` is deleted if unused.

- [ ] Step 1: rewrite `test-day-work.mjs` with every spec example (hours and ₹) and the lunch cases. Run: FAIL.
- [ ] Step 2: implement; pass each worker's shift into every caller. Add an e2e salary check that a shift change leaves a past day unchanged. Run: PASS.
- [ ] Step 3: commit `feat: pay follows the shift, with 30 paid lunch minutes`.

### Task 12: Screens and documents

**Files:** Modify `frontend/src/app/components/Settings.tsx`, `modules/review/pages/PunchReview.tsx`, `api/client.ts`, `README.md`, `docs/MODULES.md`.

- [ ] Step 1: Settings drops "Standard Daily Work Hours" and "Midnight Rollover Logic", shows "Lunch Break Duration" (mins paid per shift); review label reads "Shift over 16 hours".
- [ ] Step 2: rewrite the README rules and "Work dates" sections.
- [ ] Step 3: frontend `tsc`, build and tests PASS; browser check of Settings. Commit `docs: shift rules in settings, review labels and README`.
