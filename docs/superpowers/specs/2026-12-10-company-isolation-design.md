# Company isolation

## Goal
Each company signs in with its company account (a username and password) and sees only its own data, kept in its own database. That account runs the dashboard and sets up the kiosk. Managers also sign in by username. Workers never sign in. Nobody types a company code or an email. The company already using FAMS keeps working without doing anything.

## Non-goals
Public sign-up, email sign-in or invitations, worker logins, billing, a super-admin screen, per-company domains, moving existing data.

## Roles inside a company
FAMS already has roles (`admin`, `hr`, `supervisor`) with supervisor permission switches in Settings. **They stay exactly as they are**: no renaming, no new permission table. They simply apply within each company, so each company has its own users and its own switches. The company account you create is that company's `admin`.

## Approaches
| Option | Trade-off | Verdict |
|---|---|---|
| One app, one database per company | Needs a request-to-company layer; one deploy for all | **Chosen** |
| One copy of the app per company | Almost no code; cost and updates grow with each company | Rejected beyond 2–3 companies |
| One shared database with a company column | Every query must filter; one miss leaks wages and faces | Rejected |

## How it works
- **Single-company mode.** With `REGISTRY_DATABASE_URL` unset, FAMS behaves exactly as today. This is the safe rollout and the way back.
- **Registry.** A small separate database holds the companies (`id`, `name`, `dbName`, `status`, `createdAt`) and the login directory (`username` to company). **A username is unique across all companies**, ignoring case. No passwords: those stay in the company's own database. The current database is registered as company one, with all its usernames listed.
- **Finding the company at sign-in.** The username is looked up in the directory.
- **Creating a company.** The FAMS owner runs `npm run company:add -- "<company name>" <username>` and enters a password. It creates the database, applies migrations, creates the account and lists the username. A half-finished company is never left usable. The old `/setup` page is off in multi-company mode.
- **Managers.** Added on the existing Users screen. A username already taken anywhere is refused, so use names such as `ravi.acme`. Removing a user removes the directory entry.
- **Passwords.** The owner can reset a company account with a command. Existing security questions keep working.
- **One central switch.** `db.ts` returns the Prisma client of the company in the current request or job (`AsyncLocalStorage`). With no company set it **throws**; it never falls back to a default.
- **Where the company comes from.** A signed session: its `company` claim. A kiosk: the company inside its token. Sign-in and recovery: the username. Never a header or query parameter.
- **Old credentials.** Sessions and kiosk tokens with no company belong to company one, so its tablet needs no re-pairing.
- **Shared state, now per company:** settings cache, kiosk token, live updates (one socket room per company), login lockout keys, scheduled jobs (run once per company), payroll export folder, audit chain (already inside each database).
- **Offline kiosk queue.** Each queued punch is tagged with its company and is only sent with that company's token. A tablet moved to another company keeps the old punches and says so.
- **Environment-wide settings.** `ADMIN_GOOGLE_EMAIL`, `ADMIN_RESET_*` and `FAMS_SITE_NAME` apply to company one only. SMTP stays shared. One face-encryption key for the deployment.
- **Connections.** At most 3 per company, closed after 10 minutes idle.
- **Migrations.** At start, applied to each company database in turn. One failure makes that company unavailable (503) and leaves the others running.
- **Disabling.** A disabled company cannot sign in or punch. Its database is kept.

## Screens (design system)
No new components, colours or spacing. The sign-in screen stays as it is.

| Screen | Change |
|---|---|
| Users | Says when a username is already taken |
| Kiosk pairing | Sign in on the tablet with the company account. The tablet then keeps only the kiosk token, never the sign-in |
| Navigation, kiosk header | Company name under "FAMS", one line, truncated with the full name in `title` |

## Risks
- A code path that creates its own Prisma client skips the switch: a test forbids `new PrismaClient` outside `core`.
- The Postgres connection limit caps active companies. Check the Render plan.
- All companies share one server: an outage or a bad deploy affects all.

## Done when
A two-company test shows that A's sign-in and kiosk token cannot read, write or receive anything of B's, and the existing tests pass with `REGISTRY_DATABASE_URL` unset.
