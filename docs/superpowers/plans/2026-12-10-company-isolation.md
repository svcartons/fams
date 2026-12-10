# Company isolation: build plan

Spec: [../specs/2026-12-10-company-isolation-design.md](../specs/2026-12-10-company-isolation-design.md)

Branch `feat/company-isolation` from `main`, after `feat/fix-missed-checkout` is merged. Each step is one commit with passing tests. Nothing is deployed without the owner's go-ahead.

## 0. Check the host
- [ ] Confirm the Render database user can `CREATE DATABASE`, and note its connection limit and backup coverage for added databases. If it cannot, stop and decide on hosting first.

## 1. The switch
- [ ] `backend/src/core/tenant.ts`: `runAsCompany(code, fn)`, `currentCompany()`, client cache (limit 3, idle close).
- [ ] `backend/src/core/registry.ts`: registry table and lookups.
- [ ] `db.ts`: forward to the current company's client; throw with none; single-company mode unchanged.
- [ ] Tests: two databases in parallel requests never cross; no context throws; unset registry behaves as today.

## 2. Sign-in and sessions
- [ ] `company` claim in the session; resolve it in `authMiddleware.ts` before any query.
- [ ] Login directory: the username finds the company; unique across companies, ignoring case. Same error for unknown username and wrong password.
- [ ] Users screen: adding, renaming and removing a user updates the directory; a taken username is refused.
- [ ] Lockout keys include the company; `/setup` off in multi-company mode.
- [ ] Middleware that reads settings before sign-in (`ipWhitelist`, `https`) has a company or is skipped.
- [ ] `npm run company:add`, `company:disable`, `company:reset-password`.
- [ ] Tests: A's session on B's records returns 404/403; a forged or altered claim is refused; a failed `company:add` leaves nothing usable.

## 2c. Roles
- [ ] No changes to roles or permissions.
- [ ] Tests: each company's permission switches affect only that company; the existing role tests pass.

## 3. Kiosk
- [ ] Kiosk token carries the code; legacy token resolves to company one.
- [ ] `kiosk-bootstrap` and `kiosk-google` are per company.
- [ ] Offline queue tags punches with the company.
- [ ] Tests: B's token sees none of A's faces; a queued A punch is never sent as B.

## 4. Background work and live updates
- [ ] Socket rooms per company; every emit targets one room.
- [ ] Settings cache keyed by company.
- [ ] Maintenance, retention and missed check-out jobs loop over active companies; one failure does not stop the rest.
- [ ] Export files in a folder per company.
- [ ] Tests: B's socket gets nothing from A's punch; each job writes only to its own database.

## 5. Operations
- [ ] Start-up migrations per company (replaces the single `migrate deploy` in the Dockerfile).
- [ ] Backup script covers every company database and the registry.
- [ ] README: add a company, restore one company.
- [ ] Limit allowed web origins to the app's own address (today any `vercel.app` site is allowed).
- [ ] Measure memory and connections with 5, 10 and 20 companies.

## 6. Screens
- [ ] Company name in navigation and kiosk header.
- [ ] Kiosk pairing by company account, leaving no sign-in on the tablet.
- [ ] Taken-username message on the Users screen.
- [ ] Browser check at phone and desktop widths, with two companies.

## 7. Prove it, then roll out
- [ ] Guard test: no `new PrismaClient` outside `core`; every route covered by the two-company test.
- [ ] Security review of the whole branch.
- [ ] Roll out: back up; deploy with the registry unset and confirm nothing changed; then set it, register the current database as company one with all its usernames, and check sign-in and a kiosk punch. Way back: unset the variable.
