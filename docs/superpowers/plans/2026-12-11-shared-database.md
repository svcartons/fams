# One shared database: build plan

**Spec:** `docs/superpowers/specs/2026-12-11-shared-database-design.md`
**Branch:** `feat/shared-database`. Nothing merges until step 8 passes and the owner says so.

## Rules for every step
- Company comes only from the signed session, kiosk token or username at sign-in.
- Every company table has `company_id`, set by the database, with row security forced.
- No query reaches a company table without going through the company helper in `db.ts`.
- Roles, permissions and screens do not change.
- Each step ends with all tests passing and a commit.

## Step 0. Proof (decides whether we go on)
- Owner runs in Render's PSQL and reports `t`/`f`:
  `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;`
  Both must be `f`. If either is `t`, a second, restricted database user is needed for the app.
- Throwaway script: one table with row security, Prisma client extension that wraps each query in a transaction starting with `set_config('app.company_id', id, true)`.
- Prove: no company set returns no rows; company 2 cannot read, update or delete company 1's rows; 200 mixed requests at once on a pool of 3 never cross; a nested `$transaction` keeps the setting.
- **Stop and report if any of these fail.**

## Step 1. Schema and migration
- `prisma/schema.prisma`: `Company` model; `companyId` on all 11 company models; per-company unique keys (`@@unique([companyId, employeeCode])`, `[companyId, key]`, `[companyId, clientEventId]`, `[companyId, workerId, date]`); links that include `companyId`; indexes led by `companyId`.
- One migration: create `companies` and `logins`, add `company_id` with default `current_setting('app.company_id')::int`, fill existing rows with 1, swap keys and links, enable and force row security with one policy per table.
- `scripts/undo-shared-database.sql`: back to the old layout, refused if more than one company exists.
- Test: migrate a copy of the current schema with sample data; row counts and one salary report match before and after; undo restores them.

## Step 2. Company-scoped database access
- `src/db.ts`: one pool; the exported client runs every query inside a transaction that sets the company first; throws with no company when several are on.
- Helper for explicit transactions and raw SQL (`punches/service.ts` advisory lock, `corrections.ts`, `review/service.ts`, `settings.ts`, `shifts.ts`).
- Keep `withFacePhotos` working on the new client.
- Test: the step 0 checks, against the real schema.

## Step 3. Lookups by per-company keys
- Replace `findUnique({ employeeCode })`, `findUnique({ key })` and similar with the compound keys (about 24 settings calls and the worker routes).
- Owner reports (`owner/store.ts`) and registry queries move to the same database, outside row security.

## Step 4. Companies, sign-in and sign-up
- `core/registry.ts` reads `companies` and `logins` from the main database.
- `core/createCompany.ts`: insert company, admin, shifts, settings in one transaction. No new database.
- `cli/company.ts`, `routes/signup.ts`, `core/resolveCompany.ts`, `socket.ts`, scheduled jobs (`forEachCompany`), settings cache, factory reset, payroll exports: same behaviour, new storage.
- `MULTI_COMPANY=true` replaces `REGISTRY_DATABASE_URL`; startup refuses it if the database user can bypass row security.

## Step 5. Remove the per-database code
- Delete `core/provision.ts`, per-company pools in `core/tenant.ts`, `migrate.ts` loop over companies, the backup script's per-database loop. Dockerfile runs `prisma migrate deploy` again.
- Update README, `.env.example`, `docker-compose.yml`.

## Step 6. Tests
- Existing: `npm test`, `test:isolation`, `test:signup`, `test:reports`, `test:photos`, frontend tests and build.
- New `test:shared`:
  - every table in the database with `company_id` has row security forced, and every Prisma model except the owner's tables has `companyId` (fails when a new table forgets);
  - two companies with the same employee code, setting keys and shift names;
  - a worker of company 2 cannot be linked to an event of company 1, even by direct SQL;
  - with no company set, every company table reads as empty.

## Step 7. Review
- Independent security review of the branch, attacker being another company's admin. Fix what it finds, with tests.

## Step 8. Rehearse, then go live
**The kiosk must be off during the deploy.** While the change is being applied, the old server is still answering but sees no rows (it does not name a company). It would answer the kiosk with "token revoked", the kiosk would unpair itself, and that punch would be lost. Kiosks do **not** queue punches in this case. So: deploy only while the factory is closed, with the kiosk tablet switched off or its page closed. Dashboard users will see empty screens for those minutes.

### 8a. Before the day (owner)
1. Change the Render database password (it was shown in a terminal) and update `DATABASE_URL` on the backend. Check sign-in.
2. On the Render dashboard note: the PostgreSQL version, whether the database plan has backups and how to restore one, and whether merging to `main` deploys by itself.
3. On the backend's environment: `MULTI_COMPANY` and `REGISTRY_DATABASE_URL` are both unset.

### 8b. Rehearse on a copy of live data
1. Run `backend/scripts/rehearse-live-copy.sh` (built and tested on a fake live database with sample data; add `--keep` to keep the copy for step 3). It asks for the external database URL at a hidden prompt, passes it to `pg_dump` through environment variables (never as an argument), and restores into a throwaway local container owned by a user that cannot bypass row security. It then records row counts and a checksum of every table, runs the migration, compares, runs the undo script, compares again, and migrates once more.
2. The owner runs it. Pass: every row unchanged after the migration and after the undo.
3. Start the new server against the copy; the owner signs in and compares last month's salary report with live. Face photos need the live `BIOMETRIC_ENCRYPTION_KEY`; without it they are blank, which is expected locally.
4. Delete the container and the dump: they hold real names, password hashes and face data.

If the migration fails here, fix it and rehearse again. Do not go on. (All links it adds existed before, so orphan rows are not expected; the new capital-insensitive username list fails if two usernames differ only in capitals.)

### 8c. Go live (factory closed)
1. Push the branch and open the pull request (public repo: check the diff holds no real data). Do not merge yet.
2. Switch the kiosk off. Back up the live database and note the time.
3. Merge. Watch the Render deploy log until the new server is listening.
4. Check on the dashboard: sign-in, Today, a worker photo, one report. Then switch the kiosk on: it must still be paired, and a test punch must appear.

### 8d. If something is wrong
1. Switch the kiosk off.
2. On Render, roll back to the previous deploy first. This also stops the new code from applying the change again.
3. Run `backend/scripts/undo-shared-database.sql` on the live database (only valid while there is one company). Check sign-in and a punch.
4. Revert the merge on `main` before turning automatic deploys back on.
5. Restore the backup only if the undo fails: it loses everything recorded since the backup.

If the migration itself fails during the deploy, the old server keeps running on the old structure, but Prisma records a failed migration that blocks the next start. Switch the kiosk off and clear it with `prisma migrate resolve --rolled-back 20261212000000_shared_database` before anything restarts.

## Step 0 result (11 Dec 2026)
Passed locally on PostgreSQL 15 with Prisma 5.22, the app user owning the table and unable to bypass row security (`backend/scripts/proof-row-security.mjs`):
- each company reads and writes only its own rows; with no company set, the table is empty;
- company 2 cannot read, change, delete, insert into or move rows to company 1, even with raw SQL;
- multi-step transactions keep the company; a failed one leaves nothing;
- 600 mixed requests on a pool of 3 connections never crossed.

Lessons for step 2:
- Prisma runs a query only when it is awaited. The company helper must await inside the company's context. A query awaited outside it sees nothing and cannot write, so the mistake fails safe but must be caught by tests.
- Each guarded query costs extra round trips (about 1.1 ms more locally). Measure on Render before going live.

Still open: the Render database user's `rolsuper` and `rolbypassrls`.
Answered later: the Render user has neither (`f|f`), so row security binds it and no separate user is needed.

## Step 1 result (11 Dec 2026)
Rehearsed on a throwaway copy with sample data (2 users, 25 workers, 150 punches, 26 photos and one of everything else), as a user that cannot bypass row security:
- after the change every row is identical apart from the new company number, all set to company 1; logins exist for every user;
- with no company set, all 11 tables read as empty; row security is forced on all 11;
- a second company can reuse employee codes, setting names and device event ids;
- it cannot link a punch, login, shift, kiosk, photo, correction or override to company 1's records, even by direct SQL;
- the undo script refuses when a second company exists; with one company it restores the old structure exactly and every row is unchanged; the change then applies again cleanly.

Prisma reports four links as differences on purpose: they are kept in SQL only because Prisma cannot express them (see the note at the top of `schema.prisma`).

For step 4: factory reset must clear `User.workerId` before deleting workers.

## Step 2 result (11 Dec 2026)
`src/db.ts` now uses one pool. Model queries set the company and run in one transaction; `$transaction(fn)` and raw SQL set it first inside their transaction; list-style transactions are refused, so the four that used them (review reject, correction approve, factory reset, shift delete) now pass a function. Factory reset also unlinks logins from workers before deleting them.

`scripts/test-company-database.mjs` (needs `TEST_DATABASE_URL`) passed on the rehearsal database: no context means company 1 with several companies off and is refused with it on; company 2 sees and changes only its own rows, by model, nested read or raw SQL; face photos stay encrypted; transactions keep the company, take locks and roll back; a query awaited outside its company fails without running; 400 mixed requests on one pool never crossed. The existing unit tests pass.

The build still reports 42 type errors, all step 3: lookups by employee code, setting name and device event id.

## Step 3 result (11 Dec 2026)
Every lookup by employee code, setting name or device event id now names the company, through `settingKey`, `workerCode` and `deviceEvent` in `src/db.ts` (50 lines in 12 files). The build has no type errors.

Checks: the company test also shows each company finding its own E1, its own value for the same setting and its own punch for the same device event id. Unit tests pass. On a copy of the sample data, with the test scripts' own connection defaulting to company 1, the end-to-end punch, offline sync, punch review, missed check-out and India time tests pass, and so does the face photo test. The test scripts' own lookups were updated to match.

Moved to step 4: owner reports (`owner/store.ts`) and company list queries moving into the main database, since they change together with sign-in and sign-up.

## Steps 4 and 5 result (11 Dec 2026)
Done together: once the company list lived in the main database, the per-database code had nothing left to do.
- `MULTI_COMPANY=true` replaces `REGISTRY_DATABASE_URL`. With it on, the server refuses to start if its database user is a superuser or can bypass row security.
- `core/registry.ts` reads `companies` and `logins` from the main database. Logins are kept up to date with one company too (first-time setup now records its admin), so turning several companies on needs no copying.
- `core/createCompany.ts` makes the company, its login, admin, shifts, settings and kiosk token in one transaction: a failed sign-up leaves nothing behind.
- The owner's command: `init` became `name` (company 1 exists from the migration); `add` needs `MULTI_COMPANY`; enabling a company no longer migrates anything.
- Owner error reports use the main database and always show the company name.
- Removed: `core/provision.ts`, per-company connection pools, `databaseUrl`, `MAX_COMPANY_POOLS`. `migrate.ts` migrates the one database. The seed fills company 1.

Checks on throwaway databases, the server's user unable to bypass row security: the two-company test (sign-in, workers, kiosks, forged sessions and tokens, live updates, settings, one username list, a disabled company, switching back to one company, and the refusal to start for a user that could bypass row security), the sign-up test, owner reports, face photos, the company database test, the end-to-end punch tests and the unit tests all pass.

## Step 6 result (11 Dec 2026)
- New `npm run test:shared` (`scripts/test-shared-database.mjs`), on its own throwaway database:
  - every Prisma model except Company and Login has `companyId`; every table in the database is either a known company table or an owner table (`companies`, `logins`, `error_reports`, `_prisma_migrations`), and each company table has `company_id`, forced row security and the `company_only` policy;
  - the four links Prisma cannot declare exist;
  - with no company set, every company table reads as empty and refuses writes;
  - two companies use the same employee code, shift name, setting and device event id;
  - by direct SQL, a company cannot link a punch, login, shift, kiosk, photo, correction or override to another's records, write a row as another company, move a row to it or delete its rows;
  - then runs the app client test (`test-company-database.mjs`) on the same database.
- The guard was checked against two deliberate mistakes, a new table without `company_id` and a table with row security not forced: it failed on both.
- `scripts/lib/testDatabase.mjs` makes throwaway databases owned by a user that cannot bypass row security, like the hosted one. The isolation, sign-up, owner report and photo tests use it. The end-to-end tests' own connections name company 1 (`options=-c app.company_id=1`) while the server sets the company itself, so the database needs no default.
- Passing: `npm test`, `test:shared`, `test:isolation`, `test:signup`, `test:reports`, `test:photos`, the four end-to-end tests, and the frontend tests and build.

## Step 7 result (11 Dec 2026)
An independent security review of the branch, with another company's admin, supervisor or kiosk as the attacker, and anyone using public sign-up or sign-in.

Found and fixed: `User.email` was still unique across all companies. A company admin could add a user with someone's email and learn from the refusal whether that person used FAMS at another company. They could also claim another company's Google admin email before that admin's first Google sign-in, which would then fail. Email is now unique within a company only (`@@unique([companyId, email])`), in the schema, the migration and the undo script. The "already exists" message now says whether the username or the email clashed. `test:shared` checks that two companies can use the same email.

Checked and found sound: the company-scoped client (no path runs a query without the company, and code outside a company fails safe); the few uses of the database with no company set (company list, logins, error reports, and company creation, which sets the new company before writing its rows); the migration and undo; the startup refusal for a user that can bypass row security; company choice at sign-in, kiosk unlock and Google sign-in; kiosk tokens and sessions; sign-up; background jobs and live updates; factory reset and rejecting a punch. Other columns unique across companies (`googleId`, `workerId`, photo `eventId`, kiosk pairing codes) hold server-made ids or are only written by company 1, so they reveal nothing.

Rehearsed again on the sample data: the changed migration keeps every row, Prisma reports only the four SQL-only links as differences, and the undo returns the old structure exactly with every row unchanged. All backend suites, the end-to-end tests, and the frontend tests and build pass.

## Salary advances added (11 Dec 2026)
`feat/advances` (svcartons/fams#20) was merged into this branch. `Advance` and `AdvanceRepayment` got `company_id`, same-company links and forced row security, added to the shared database migration and the undo script. The migration was renamed to `20261212000000_shared_database` so it runs after the advance tables exist. Two lookups that assumed one company, and one list-style transaction, were changed. `test:shared` and `test:isolation` now check that companies cannot see, add to or remove each other's advances. All suites pass on PostgreSQL 17. The undo was run on an empty database and the update applied again; with data it has not been rehearsed since this change, which step 8b does on the live copy.

## Rehearsal script (13 Dec 2026)
`backend/scripts/rehearse-live-copy.sh` was tested against a stand-in live database (PostgreSQL 17, old structure, 25 workers, 150 punches, an advance and a repayment). Its first run found a real fault in the undo script: re-adding the advance links failed while row security hid the workers. The undo now runs as company 1 (`SET LOCAL app.company_id = '1'`, safe because it refuses with more than one company). After that fix the update, the undo (rows and structure identical) and a second update all pass. It has not yet been run against the real live database.
