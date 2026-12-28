# FAMS reliability review · 26 December 2026

The release candidate is the local codex/fams-p0 worktree joined with origin/main at dd4ec3b. The original shared-database checkout has earlier in-progress edits. Use this worktree for review. No deployment, production database change or live device test was performed. P1 remains on hold.

## P0 release checklist

| Area | Implemented and verified locally | Remaining acceptance work |
| --- | --- | --- |
| 1. Punch durability | With offline mode enabled, the kiosk saves before posting, retries the original ID, requests persistent browser storage and retains ambiguous outcomes. A Chrome request survived two offline reloads and synchronized once. | Power-cut trials on supported tablets. Cold start without settings or a roster needs a supervisor to record missing attendance. Face data is not cached for cold start. |
| 2. Concurrent punches | Worker locks and company-scoped IDs cover simultaneous submissions. Tests exercised late rejection replays, a reused ID for a different worker and competing approval and rejection. | Validate simultaneous physical kiosks at shift change. Records already deleted before migration cannot be reconstructed from a missing ID. |
| 3. Finalized payroll | Close, repayments, audit and frozen report plus CSV commit together. Reopening is transactional. A repeated close returns the existing export. Database guards cover punch, leave and override writes. Concurrent close, rollback on forced insert failure, overnight approval, later wages and later advances passed. | Reconcile legacy disk snapshots before upgrade. A missing legacy snapshot shows recalculated figures with a prominent warning; reconcile affected periods before release. Test production-sized closes. |
| 4. Company isolation | Forced row security, mixed pooled requests, API and socket isolation passed. Upgraded a populated two-company database with repeated worker codes and punch IDs and checked each history independently. | Verify the deployed database role, pairing changes and physical separation of backup locations. |
| 5. Recovery | The current branch already has encrypted per-company backups. Extended them to preserve punch history and frozen payroll. Restored 4,707 synthetic rows, verified decryption of a test template, tested rollback, corruption and company boundaries. The Compose dump and payroll archive are now packaged into an authenticated encrypted copy; wrong keys and changed bytes fail before restore. An isolated database restore passed. | Confirm an independent factory copy, protected key custody, fresh-host recovery time and historical downloads. The unencrypted local backup volume still needs physical protection. |
| 6. Queue integrity | Both browser stores are read. Healthy IndexedDB records can sync despite a corrupt fallback. Invalid bytes are preserved. Chrome replayed 7,000 synthetic photo-free records through a mock endpoint. A separate test repeated a lost acknowledgement. | Measure actual device quotas with photos and run seven days on target hardware. Corrupt fallback bytes require recovery, and a destroyed unsynced device can still lose records. |
| 7. Face fallback | Camera loss opens a recovery path. The supervisor uses New correction after checking identity, shift and the recorded time. No ID document data is collected. | Test printed images and phone video, poor light, safety equipment, accessibility, camera unplugging and measured false accepts and rejects on factory devices. |
| 8. Payroll accuracy | Wage, overnight, leave, holiday, advance and correction suites passed under UTC. A three-day ₹3,000 reference case and a forced export failure test cover totals and rollback. Pay policies were preserved. | Compare an independently calculated factory month before relying on payroll. Some calculations still use floating point. |
| 9. Audit preservation | Append-only punch history captures baseline, inserts, updates and deletes without photographs. Rejections retain the reason and identifiers. Restore keeps the existing journal and adds missing entries. | Review retention requirements and production storage growth. The journal does not make every general-purpose audit entry immutable against privileged database operators. |
| 10. Emergency attendance | Supervisors record missing attendance with New correction. Approval checks for a later competing scan. A rejected or approved correction cannot be replayed into another decision. | Rehearse with the factory supervisor. Use the register if there is no working device or the local save fails. |

## 27 December review fixes

The six agreed closed-month and kiosk fixes are implemented in this worktree: late punches are retained with `month_closed` review, missing legacy snapshots show recalculated figures with a warning, worker summaries read the same frozen report, closed-month missing check-outs can be accepted, factory reset works with finalized payroll, and scanner startup retries after slow settings responses. The fast punch path interprets PostgreSQL JSON timestamps as UTC and filters client event IDs by company. Concurrent kiosk starts share one token. The unverified kiosk request flow and its migration were removed. A supervisor can acknowledge the unreadable queue warning after checking attendance. Saved queue items sync when connectivity returns even if scanner settings are unavailable.

The P0 punch suite passed with both `TZ=UTC` and `TZ=Asia/Kolkata`. The remote database simulation measured 1.76 seconds after idle and 1.88 seconds after another punch. Frontend unit, type, build, and real Chrome offline replay checks passed. Before release, count finalized live periods without a saved snapshot and reconcile any affected months. The live database and factory tablets were not accessed during these checks.

## 28 December review recheck

The review page now marks closed months, offers Accept for a closed month with a missing check-out, and hides actions that would fail. For a late closed-month punch it shows both Accept and Reject, with a plain explanation that the finalized pay does not change. The server permits rejection only for a `month_closed` punch received after finalization; its punch history and rejection audit remain. Pairing retries stop when an administrator starts unlocking the tablet, so a pending retry cannot start a second scanner. Rendered review-card tests cover the actions and wording, and the P0 punch suite passed in UTC and Asia/Kolkata.

The owner has not decided whether factory reset should erase PunchHistory. Its current retention is unchanged. The local join with origin/main at dd4ec3b kept both WorkerCheck and PunchHistory. The joined P0 suites passed in UTC and Asia/Kolkata; worker checks, recovery, company isolation, security, backup, backend and frontend units, type checks and frontend build passed. The simulated remote punch check measured 1.73 seconds after idle and 1.33 seconds on the next punch.

## Release gates

1. Preserve legacy exports and recovery keys before applying migrations. The history migration briefly locks attendance for its baseline copy. Rehearse it on a production-sized staging database and schedule accordingly.
2. On a paired tablet with offline mode enabled, disconnect during a punch and restart. Verify the waiting count, reconnect and reconcile every event ID. Check a full device, browser eviction and simultaneous kiosks. Never clear device data during the drill.
3. Rehearse the fallback below with a real supervisor. Test rejected and accepted corrections. Record the identity check and reason.
4. Restore an independently saved encrypted file to an isolated host with the protected key. Check worker counts, a consented test enrollment, a rejected ID, month totals and original downloads. Measure recovery time.
5. Compare the factory's reference payroll and investigate every difference. The optimized simulated remote database test now asserts a two-second server response for both a quiet spell and a following scan at 125 ms each way. Measure the full camera-to-confirmation time on each factory tablet and the deployed network before accepting the target.

The speed test waits 31 seconds after a settings change, then checks both punches. Two repeat runs measured 1.62–1.63 seconds for the first and 1.31–1.34 seconds for the next. The server refreshes cached settings before expiry; a database failure or a punch during startup still needs field measurement. The new database functions select settings and acquire a worker lock under row security in one call each. The P0 suite, company isolation, security checks and backend unit tests passed after this change.

## Emergency attendance procedure

1. If a scan is unconfirmed, direct the worker to a functioning kiosk or supervisor. Keep the affected tablet powered and preserve browser data. Never clear storage to resolve a queue warning.
2. The supervisor records worker code, site, actual local time and date, intended action, reason and supervisor identity on a controlled shift register. Keep the register private. Record an unresolved claim instead of assuming absence.
3. After connectivity returns, sync every device and review pending, held and refused records. Compare the register against the worker's shift, including the preceding date for night work.
4. In Manual corrections, use New correction for missing entries after verifying the register and worker ID. Record the register reference and reason. An authorized approver checks the original time, duplicate risk and resulting hours. Escalate finalized periods to the owner for a documented adjustment.
5. Reconcile register entries against accepted events and payroll totals. Resolve exceptions before closing the affected payroll. Protect and retain the register under the factory's records policy.

## P1 and P2 inventory

| Topic | Present | Gaps |
| --- | --- | --- |
| Failure recovery and health | Compose restarts, backend health endpoint, socket updates, reconnect polling, queue counts and owner reports | Unified device health, stale-sync and failed-backup alerts, durable job retries, automatic rollback and camera recovery |
| Access and privacy | Roles, session revocation, login lockouts, MFA, biometric protection, photo retention and admin recovery utilities | Verify owner recovery, independent key restoration, device revocation and least privilege in deployment |
| Attendance policies | Shift windows, overnight work dates, break rules, missing checkout review, grace and overtime rules | Validate split and rotating shifts, transfers, leave interactions, retroactive policy versions and all calendar edges |
| Financial controls and user mistakes | Corrections, overrides, advance deductions, export history and explicit reopening | Bulk previews, impact calculations, reversals, comprehensive pre-close checks and exact currency accounting |
| Availability and scale | Modular punch and review services, PostgreSQL indexes and locks, isolated companies and small sync batches | Load tests at shift change, background-job isolation, recovery site, local gateway and failover drills |
| Enterprise features | Worker directory, reports and audit export | Multi-location operations, additional hardware, payroll comparisons and predictive diagnostics need separate validation or development |
| Targets | Functional regression suites, one synthetic restore and a two-second remote database server response test | No measured full scan target on factory tablets, seven-day offline guarantee, disaster recovery objective or 90-day endurance result |

## Reproducing the checks

Use a disposable local PostgreSQL 15 instance with a test-only superuser at TEST_PG. Never point destructive individual end-to-end scripts at an operational database. The P0 runner creates separate migrated databases and temporary export folders. Run from the backend directory after installing dependencies and generating Prisma.

- npm test
- npm run test:p0
- node scripts/test-backup-restore.mjs
- node scripts/test-shared-database.mjs
- node scripts/test-company-isolation.mjs
- npm run test:backup
- npm run test:leave
- npm run test:wages
- npm run test:night
- npm run test:corrections
- npm run test:speed
- node scripts/e2e-security.mjs

In the frontend directory run npm test, npx tsc --noEmit and npm run build. CI includes the new storage tests, shared database checks, security checks and four P0 scenarios. The PostgreSQL archive restore drill ran locally; hosted CI and the production Docker upgrade remain unverified.

The optional browser check runs with node scripts/test-kiosk-chrome.mjs from the frontend directory after a production build. It uses Playwright, a separate local Chrome profile and a mock endpoint. The run used Playwright 1.60.0 in a temporary directory via NODE_PATH. No browser dependency was added to the application. Local database tests used PostgreSQL 15. The hosted CI configuration targets PostgreSQL 18.
