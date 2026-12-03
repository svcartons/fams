# FAMS modules

FAMS is being split into modules so each feature lives in one place and can change without touching the rest. The split happens **one module at a time**. Each step keeps behaviour the same, passes the tests, and ships as its own PR.

## Target layout

```
backend/src/
  core/              db, logger, client IP, CORS origins, socket, scheduler, crypto
  modules/<name>/
    routes.ts        HTTP only: parse the request, call the service, send the response
    service.ts       the module's work (database reads and writes)
    rules.ts         pure logic with no database access, unit-tested
    jobs.ts          scheduled jobs, registered with core/scheduler
    index.ts         the module's public API for other modules
frontend/src/
  core/              api fetch helper, auth, layout, navigation, ui kit, socket
  modules/<name>/
    pages/           routed screens
    components/
    api.ts           this module's calls to the backend
    settings/        this module's section of the Settings page
    *.ts             pure logic, unit-tested
```

## Rules

1. **Imports:** a module imports another module only through that module's `index.ts`. It never reaches into another module's files.
2. **Core:** `core` never imports from a module.
3. **Routes stay thin.** Rules that need testing go in `rules.ts`, as pure functions with no database access.
4. **Settings:** each module owns its settings, meaning its default values and its section of the Settings page. The Settings page only assembles the sections.
5. **Scheduled jobs:** each module registers its own jobs. There is no shared list of jobs in one file.
6. **Tests:** every module's `rules.ts` has a test script, run by `npm test`.

## Modules

| Module | What it owns | Backend today | Frontend today |
|---|---|---|---|
| **kiosk** | The floor scanner: camera, scanning, sleep and wake, live check, offline queue, kiosk token and pairing | `settings.ts` (kiosk-bootstrap, regenerate-kiosk-token), `ensureKioskToken.ts`, the kiosk allowlist in `authMiddleware.ts` | `KioskMode.tsx`, `kioskRules.ts`, `kioskOfflineQueue.ts`, `kioskToken.ts`, `wakeLock.ts`, `PwaInstallButton.tsx`, `usePwaInstall.ts` |
| **faces** | Face enrollment, descriptors, encryption, retention and purge | `workers.ts` (`/faces`, enroll), `faceDescriptor.ts`, `biometricCrypto.ts`, the biometric retention job, `purge-descriptors` | `FaceRegistrationModal.tsx`, `faceQuality.ts` |
| **punches** | Recording check-ins and check-outs: punch rules, work date, live status, offline sync; later flags and photos | `attendance.ts`, `punchRules.ts`, `workDate.ts`, the missed-punch job | `Today.tsx` (live board) |
| **corrections** | Manual corrections and their approval | `corrections.ts` | `ManualCorrections.tsx` |
| **workers** | The worker directory: add, edit, deactivate | `workers.ts` (CRUD) | `WorkerDirectory.tsx` |
| **shifts** | Shift definitions and capacity | `shifts.ts` | the shifts section of `Settings.tsx` |
| **payroll** | Hours to wages, salary periods, overrides, payroll exports | `report.ts` (salary, overrides), `payrollRules.ts`, `salaryPeriod.ts`, `attendanceCalc.ts`, `settings.ts` (payroll-exports), the export code in `maintenance.ts` | `SalaryCalculator.tsx`, `usePayrollPermission.ts` |
| **reports** | The dashboard, daily and monthly reports | `report.ts` (daily, month-summary), `dashboard.ts` | `Reports.tsx`, `DailyReport.tsx` |
| **auth** | Login, Google sign-in, MFA, users, password reset, lockout, sessions | `auth.ts`, `authMiddleware.ts`, `rateLimitMiddleware.ts`, `totp.ts`, `loginLockout.ts`, `adminPasswordReset.ts` | `Login.tsx`, `Setup.tsx`, `ForgotPassword.tsx`, `useAuth.tsx` |
| **settings** | Storing and caching settings, and assembling the Settings page from module sections | `settings.ts` (get, put, system-info, factory-reset), `settingsDefaults.ts`, `settingsCache.ts` | `Settings.tsx` (3,114 lines, split by section), `useSettingsPermission.ts` |
| **audit** | The tamper-evident audit log, its export and retention | `audit.ts` (route and util), `audit-export`, `purge-audit` | `AuditLogs.tsx` |
| **notifications** | Webhook and email alerts, and quiet hours | `notifications.ts` | the alerts section of `Settings.tsx` |
| **onboarding** | The welcome page and the guided tour | — | `Welcome.tsx`, `tour/*` |
| *core (shared)* | Database, logging, IP handling, CORS, socket, scheduler, the API fetch helper, layout, navigation, UI kit | `db.ts`, `logger.ts`, `helpers.ts`, `allowedOrigins.ts`, `socket.ts`, `index.ts` | `api/client.ts` (split per module), `layout/*`, `Navigation.tsx`, `ui/*`, `StatusBadge.tsx` |

**New modules from planned features:**
- **review:** the punch review page and API. It reads punch flags and photos through `punches/index.ts`.
- **punches/flags:** a list of flag checks. An AI photo check can be added later as one more entry.
- **punches/photos:** storing and expiring punch photos.

## Order

| Step | What | Why this order |
|---|---|---|
| 1 ✅ | **kiosk** (frontend): split `KioskMode.tsx` into camera, scanner, punch, sleep and screen parts. **Done:** `frontend/src/modules/kiosk/` holds `KioskPage.tsx`, `useCamera.ts`, `useScanLoop.ts`, `useSleep.ts`, `faceEngine.ts`, `punch.ts`, `rules.ts`, `settings.ts`, `offlineQueue.ts`, `token.ts`, `wakeLock.ts`, `api.ts`, `index.ts` and `components/` (KioskChrome, PairingScreen, StatusScreen, LiveStage) | The live check is next, and it would add about 300 lines to an already mixed 1,067-line file |
| 2 ✅ | **punches** (backend). **Done:** `backend/src/modules/punches/` holds `routes.ts` (`/api/attendance`), `service.ts` (live punches and offline sync), `punchRules.ts` and `workDate.ts` (pure), `rollover.ts`, `jobs.ts` (photo retention, missed check-out alert), and the review flags, photos and refusals | The live check adds photos and flags here |
| 3 ✅ | **Live check and punch review**. **Done** (lean scope, ahead of step 2): the live check is in `frontend/src/modules/kiosk/`, flags, photos and expiry in `backend/src/modules/punches/`, and review in `backend/src/modules/review/` and `frontend/src/modules/review/` | The feature, landed in modules |
| 4 | **settings**: split `Settings.tsx` into the sections each module owns | The largest file, but low risk; do it the next time settings change |
| 5 | **payroll**, then **auth**, then the rest | Only when a feature touches them |

**Every step:**
- keeps the URLs and the database the same;
- runs the full test suite before and after;
- adds unit tests for any rule it moves into `rules.ts`;
- for the frontend, gets a browser check of the screens it touched.
