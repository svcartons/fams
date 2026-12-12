# One shared database for all companies

Status: for review. Nothing here is built.

## Why
One database to run, back up and update, with every company's data inside it and no company able to see another's. It replaces the database-per-company design (2026-12-10). Doing it now is cheapest: several companies is off, so the live database holds one company.

## Approaches
| | Gain | Cost |
|---|---|---|
| A. Keep a database per company | Built and tested; physically apart | Many databases and pools; sign-up needs the right to create databases |
| B. Shared tables, company filter in code only | Least work | One forgotten filter leaks another company's data |
| **C. Shared tables, filter enforced by PostgreSQL (chosen)** | One database; a forgotten filter returns nothing | Large change |

## Data
- `companies` (`id` number, name, status, contact, answers). The id is the key; names can change or repeat.
- `company_id` on every company table: User, Worker, AttendanceEvent, PunchSnapshot, DailyOverride, ManualCorrection, AuditLog, Shift, SystemSetting, PayrollExport, MobileTerminal. Filled by the database from the current company, never by request input.
- Unique per company: employee code, setting key, client event id. Unique across FAMS: username, email, Google id, terminal token and pairing code.
- Links between tables include the company, e.g. `(company_id, worker_id)`. Foreign-key checks ignore row security, so this is what stops a row pointing at another company's worker.
- Indexes start with `company_id`.
- Outside row security: `companies`, `logins` (username to company, no secrets), `error_reports` (owner only).

## Protection
1. Row-level security, enabled and forced, on every company table: a row is readable and writable only when `company_id` equals `app.company_id`. With it unset, nothing is visible.
2. One connection pool. Every query runs in a transaction that first sets `app.company_id` for that transaction only, so a reused connection carries nothing over. One wrapper in `db.ts` does this; explicit transactions and raw queries use the same helper.
3. The company still comes only from the signed session, the kiosk token or the username at sign-in.
4. The server refuses to start with several companies if its database user is a superuser or may bypass row security.

## One code path
A single factory is company 1 of the same design. `MULTI_COMPANY=true` replaces `REGISTRY_DATABASE_URL` and only controls sign-up and adding companies.

## What goes away
Creating a database per company, per-company migrations and connection pools, and the need for permission to create databases.

## What gets harder
- Restoring one company: restore the backup elsewhere and copy that company's rows with a script.
- Deleting or exporting one company needs a command that covers every table.
- A heavy company slows the others.
- A fault in the protection affects everyone.

## Moving the live data
1. Rehearse on a copy of the live database; compare row counts and one salary report before and after.
2. Back up. Switch the kiosk off: it unpairs itself if the old server answers during the change (see step 8 of the plan).
3. One migration: add `company_id`, set it to 1, replace unique keys and links, turn on row security.
4. Check sign-in, a punch, Today and a report.

Old code cannot write to the new tables, so going back means running a prepared undo script (valid only while there is one company) or restoring the backup. Both are rehearsed in step 1.

## Tests
- The existing two-company test, run against the shared database.
- Directly in the database: with no company set, every table is empty; company 2 cannot read, change, delete or link to company 1's rows.
- A check that fails when any table with company data lacks `company_id` or row security, so a table added later cannot be missed.
- Two companies using the same employee code and setting names.
- Many mixed requests at once, to show one company's setting never carries to another.

## Order of work
1. Prove row security with Prisma's pool on one table, and confirm what the hosted database user is allowed to do. Stop here if either fails.
2. Migration and undo script.
3. `db.ts`, sign-in, sign-up, jobs, factory reset, exports.
4. Remove the per-database code.
5. Tests, independent security review, rehearsal.

## Not in this change
Roles and permissions, screens, and splitting data across several database servers.
