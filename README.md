# Factory Attendance Management System (FAMS)

Face-recognition attendance and wage calculation for a factory floor. Workers punch in and out at a browser kiosk; staff manage workers, corrections, reports and payroll from a web dashboard.

For Docker deployment on a factory PC, see [START.md](START.md).

## Features

- **Floor kiosk** (`/kiosk`): browser-based face recognition, installable as a PWA, with an optional offline punch queue.
- **Today view**: live status per worker, updated over Socket.IO.
- **Workers**: directory, shift assignment, and multi-sample face enrollment.
- **Reports**: daily attendance, month summary and salary calculation, with per-day hour overrides.
- **Payroll**: daily wage for the assigned shift plus hourly overtime rate, rounding rules, weekend/holiday multipliers on the daily wage, tax rate, and exports that can be finalized to lock a period.
- **Manual corrections**: request, approve and reject.
- **Audit log** and audit export.
- **Accounts**: `admin`, `hr` and `supervisor` roles, password or Google sign-in, optional TOTP MFA, configurable login lockout (per IP address and per account).
- **Notifications**: webhook and/or email (SMTP).

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite 6, Tailwind CSS 4, Radix/shadcn UI, Recharts, vite-plugin-pwa |
| Face recognition | face-api.js 0.22 (runs in the browser) |
| Backend | Node.js, Express 4, Socket.IO, TypeScript |
| Database | PostgreSQL 15 via Prisma 5 |
| Deployment | Docker Compose (nginx, backend, PostgreSQL). `frontend/vercel.json` also supports a Vercel frontend with a separately hosted backend. |

## Layout

```
backend/
  prisma/           schema and migrations
  scripts/          smoke and regression scripts
  src/routes/       API routes
  src/utils/        attendance, payroll, work date, encryption
backup/             backup script for the Docker backup service
frontend/
  public/models/    face-api model weights
  src/api/          API client
  src/app/          App, components, hooks, utils
docs/               deferred settings
design.md           UI design specification
docker-compose.yml
```

## Local development

You need Node.js 20+ and a running PostgreSQL.

```bash
npm run install:all
```

Create `backend/.env` from `backend/.env.example` and set `DATABASE_URL` to your PostgreSQL instance. Then apply the migrations:

```bash
cd backend && npx prisma generate && npx prisma migrate deploy
```

Start both servers from the repository root:

```bash
npm run dev
```

The backend listens on port 3007. Vite proxies `/api` and `/socket.io` to it. Open the Vite URL and create the first admin on `/setup`.

To load demo data, run `npm run db:seed` in `backend`. It refuses to run when `NODE_ENV` is `production` or when the database already has workers or attendance. `SEED_RESET=yes` overrides the second check and **deletes** workers, shifts, attendance, overrides, corrections and audit logs first.

## Docker

Create `.env` next to `docker-compose.yml`:

```env
POSTGRES_PASSWORD=long-random-password
JWT_SECRET=at-least-32-random-characters
BIOMETRIC_ENCRYPTION_KEY=long-random-key
GOOGLE_CLIENT_ID=
ADMIN_GOOGLE_EMAIL=
```

```bash
docker compose up --build -d
```

The app is served on `http://localhost:8080`. Migrations run when the backend starts.

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Session signing key. Required in production, 32+ characters |
| `BIOMETRIC_ENCRYPTION_KEY` | Encrypts face descriptors. Required in production. Changing it makes existing enrollments unreadable |
| `PORT` | Backend port (3007 by default, 3001 in Docker) |
| `TRUST_PROXY` | Reverse proxies trusted to report the client address: a hop count or subnet list. Unset trusts private-address proxies; Docker Compose sets 1 |
| `ORIGIN_SECRET` | With Vercel in front: the same random value (32+ characters, `openssl rand -hex 32`) in Vercel and on the backend. Proves a request came through Vercel, so rate limits use the visitor's own address |
| `CORS_ORIGIN` | Extra allowed origins, comma separated |
| `GOOGLE_CLIENT_ID`, `ADMIN_GOOGLE_EMAIL` | Google sign-in and the admin allowlist |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email notifications |
| `LOG_LEVEL` | Log verbosity |
| `COOKIE_SECURE` | Set to `false` to allow the session cookie over plain HTTP |
| `ADMIN_RESET_USERNAME`, `ADMIN_RESET_PASSWORD` | Emergency admin password reset. Remove after use |
| `FAMS_SITE_NAME` | Site name |
| `VITE_API_URL` | Frontend build only: Socket.IO server URL if not same-origin |

`docker-compose.yml` passes only the database, secret and Google variables to the backend. Add any others to its `environment` list.

## Kiosk

### Pairing

A kiosk authenticates with a shared kiosk token. In production a device fetches it automatically only if every address on its request path is private (outside production, any device can); otherwise an admin unlocks it once with Google. Regenerating the token under Settings → Security forces every device to unlock again.

Camera access requires HTTPS, except on `localhost`. The Docker setup serves plain HTTP, so floor tablets need TLS in front of it.

### Recognition

1. Enrollment captures 3–8 samples (5 by default) and stores their 128-value descriptors, encrypted with AES-256-GCM. A small avatar thumbnail is also stored.
2. The kiosk downloads the descriptors for all active workers and refreshes them every 7 minutes.
3. It scans with an 800 ms pause between scans using SSD MobileNet V1 (or Tiny Face Detector) and rejects faces that are too small, unclear or turned away.
4. A worker's distance is the **average** over their samples. A match must be below the threshold (`ai_threshold`, 0.30–0.60, default 0.55). **Lower is stricter.**
5. Two consecutive matches of the same worker start the live check (or record the punch, when the check is off).

Each accepted punch flips the worker's state: check-in, then check-out. A worker must leave the frame before the kiosk punches them again, and the server ignores punches within 3 minutes of that worker's last one.

### Shifts, lunch and refused punches

- **Shifts:** time inside the worker's assigned shift is normal time; time before it starts or after it ends is overtime, paid at the worker's overtime rate. Working the whole shift earns the full daily wage, less earns proportionally less. A worker with no shift is treated as 9 am to 5 pm, so give night workers a night shift. Each punch keeps the shift times it was made under.
- **Lunch and tea:** workers do not scan for them. Someone who stays checked in is paid through lunch. A scan during lunch counts as a check-out, and the time until the next check-in is unpaid. Lunch added by hand under Corrections is paid up to "Lunch Break Duration" per shift (30 minutes by default; turn "Don't pay lunch time" off to pay all of it).
- **The shift cycle:** a check-in counts for a day's shift from 6 hours before it starts. That day can be checked out until 3 hours before the worker's next shift (6 am for a 9 am shift, 5 pm for an 8 pm shift). A later scan starts a new day and the unfinished one is flagged as forgotten.
- **Flagged for review:** forgotten check-out, a shift over 16 hours, lunch over 2 hours, a second lunch, a check-out close to the next shift after the worker had already checked out once (it may really be the next day's arrival), an offline punch that arrived after later ones, and a kiosk time more than 1 hour old (72 hours for offline punches).
- **Refused:** deactivated workers, repeated punches and other punches the server cannot take are written to the audit log. The kiosk lists refused offline punches under "not accepted".

After the idle timeout (default 30 seconds) with no face, the kiosk goes to sleep: the camera turns off and the screen goes black. Only a double-tap wakes it, so people walking past are not punched. Switching away from the kiosk tab also puts it to sleep. The display stays on for **Screen off after** minutes (default 5) and is then left to the tablet to turn off. Browsers only allow this on HTTPS. Over plain HTTP the tablet's own screen timeout decides instead, and it only counts touches, not faces: a short timeout can turn the display off while workers are scanning, which puts the kiosk to sleep mid-queue. Over HTTP, set the tablet's timeout to cover your busiest stretch (30 minutes, for example), or serve FAMS over HTTPS.

### Live check

Blinks are measured with Google's MediaPipe face model (about 18 MB, served by this site and downloaded when a kiosk first starts the check); face recognition uses face-api.js.

Before a punch, the worker blinks a random number of times (1–5, exactly) and then turns their head twice, each turn randomly left or right, all within 15 seconds. The kiosk keeps identifying the face while it is straight on, and once more at the end, so a photo cannot be swapped for a helper's face. A pass within 10 minutes of a failure is flagged for review. After three failed attempts the punch is refused, the worker waits 30 seconds, the refusal is written to the audit log with a photo, and an alert is sent if notifications are on. Refusals made while the tablet is offline are shown but not logged. Switch it off under Settings → AI & Kiosk.

### Punch photos and review

Every punch stores a small encrypted photo for 60 days (`snapshot_retention_days`). A punch that passed only after retries, or whose face match was close to the limit, **still counts** and is listed under **Review** for admins and supervisors. A forgotten check-out is fixed there too: enter when the worker left and save. It is recorded as a manual correction, and supervisors without approval rights send it for approval. Such a card cannot be accepted, and does not expire, while the check-out is missing. Accepting clears the flag. Rejecting needs a reason, removes the punch and keeps its photo until it expires; fix an unbalanced day under Corrections. A flagged punch nobody reviews is accepted when its photo expires. Tell workers that punches are photographed.

### Settings

Under Settings → AI & Kiosk: match threshold, detector model, scan interval, retries, multiple-face warning, live check, punch photo retention, camera resolution, idle timeout, screen-off time and offline queue.

### Known limitations

- The live check stops photos and recorded videos, but not a worker helping someone over a live video call. Only the photo review catches that.
- The blink and turn thresholds have not yet been tuned on real tablets.

## Work dates

A punch is filed under the date its shift started, in IST, so a night shift stays on the evening's date. "Today" on the dashboard is the IST calendar date, plus any shift still open from the day before.

## API overview

All routes are under `/api`. Most require a session or kiosk token.

| Prefix | Purpose |
|---|---|
| `/auth` | Login, Google sign-in, kiosk unlock, session, MFA, setup, users |
| `/workers` | Worker CRUD, monthly summary, face enrollment, `/faces` for kiosks |
| `/attendance` | Punches, live status, per-worker day, offline `bulk-sync`, refused live checks |
| `/review` | Flagged and refused punches, their photos, accept and reject |
| `/corrections` | Manual corrections and approval |
| `/dashboard` | Summary and trends |
| `/report` | Daily, month summary, salary, overrides |
| `/shifts` | Shift management |
| `/settings` | Settings, payroll exports, audit export, kiosk token, factory reset |
| `/audit` | Audit log |
| `/health` | Health check |

## Several companies

One server and one database can serve several companies, each with its own users, workers, settings and kiosk. Every row carries its company's number, and PostgreSQL row security shows each request only its own company's rows. With `MULTI_COMPANY` unset, FAMS serves one company, company 1, as before.

**Turning it on** (back up first):

1. Check the database user cannot bypass row security: `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;` must show `f | f`. The server refuses to start with several companies otherwise.
2. Name the company already using FAMS: `npm run company -- name "Company name"` in `backend/` after `npm run build`.
3. Set `MULTI_COMPANY=true`, and `CORS_ORIGIN` to the address people open FAMS at. Without it, sign-in from the browser is refused.
4. Restart, and check that an existing user can sign in and the kiosk can punch.

To go back, unset `MULTI_COMPANY`. Everyone signs in again, and only company 1 can be used.

With several companies, webhooks must be public `https` addresses, and each company can send 20 alert emails an hour to at most 5 recipients.

**Self sign-up.** With several companies on and the first one registered, the sign-in screen offers "Register your company". A company answers a few questions and gets its own shifts and pay rules. `company -- list` shows who to call and `company -- answers <id>` what they answered.

Anyone can reach the sign-up page, so it is limited: `SIGNUP_DAILY_LIMIT` (default 3) per client address per day and `MAX_COMPANIES` (default 50) in all. `SIGNUP=off` closes it. The daily limit depends on the server seeing real client addresses: with Vercel in front of Render set `ORIGIN_SECRET` on both, or everyone shares one limit. A `TRUST_PROXY` count cannot do this, because Render can also be called directly.

**Day to day**

| Task | Command (in `backend/`) |
|---|---|
| Add a company and its admin | `npm run company -- add "Company name" username` |
| List companies | `npm run company -- list` |
| Block or restore one | `npm run company -- disable 2` / `enable 2` |
| Set a forgotten password | `npm run company -- reset-password username` |

- A username can be used once across all companies, for example `ravi.acme`.
- The admin sets up a gate tablet by signing in on `/kiosk`. The tablet keeps only a device token.
- Google sign-in, `ADMIN_RESET_*` and `FAMS_SITE_NAME` apply to the first company only.
- Restore one company by running `pg_restore` on its own dump and database.

## Owner dashboard

`/owner` is a private page for whoever runs the software: errors from screens, kiosks and the server, and what signed-in users send with **Report a problem**. Company accounts cannot open it.

Set `OWNER_PASSWORD` (12 characters or more) on the server to turn it on. `OWNER_EMAIL` plus the `SMTP_*` settings also emails new serious faults, at most 10 an hour. Reports are kept in one table (`error_reports`), 2,000 at most.

Reports have tokens, passwords, emails, photos and long numbers removed. A name typed into an error or a report can still appear, so treat the page as private.

## Data and backups

- Docker keeps the database in the `fams-postgres-data` volume.
- The `backup` service runs `pg_dump` once a day into the `fams-backups` volume and deletes dumps older than 14 days. Set `BACKUP_INTERVAL_SEC` and `BACKUP_KEEP_DAYS` in `.env` to change this. Dumps include password hashes and encrypted face data, so protect copies of them.
- Copy dumps off the machine as well; a volume does not survive a disk failure:

  ```bash
  docker cp fams-backup:/backups ./fams-backups
  ```

- To restore, stop the backend, then run `pg_restore --clean --if-exists -d fams_db <file>.dump` inside the `fams-backup` container. Test a restore now and then.
- Hosts without Docker Compose (Render, for example) need their own database backups.
- Deleting a worker deactivates them and removes their face data, photo and punch photos; attendance history is kept.

## Tests

```bash
cd backend && npm test    # type check, build, regression scripts
cd frontend && npm test   # kiosk rules, live check and offline queue (Node 22.18 or newer)
```

GitHub Actions runs both, plus the frontend build, on every pull request.

## Deployment notes

- `frontend/vercel.json` points at a specific backend URL; change it for your own deployment.
- Some settings are stored but not enforced: see [docs/SETTINGS_DEFERRED.md](docs/SETTINGS_DEFERRED.md).

## License

MIT, see [LICENSE](LICENSE). Third-party components are listed in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).

### Existing Docker installations — preserve payroll files before upgrading

The backend now mounts a named volume at `/app/exports`. Older installations may have their only copies inside the old container. Before recreating it, pause exports, copy that directory to a new protected location with `docker cp fams-backend:/app/exports/. ./payroll-before-upgrade/` and verify the CSVs, snapshots and company subdirectories. Keep the old copy. After starting the upgraded backend, copy those files into the empty volume with `docker cp ./payroll-before-upgrade/. fams-backend:/app/exports/`. Verify historical downloads before resuming exports. If the destination already contains files, reconcile the two sets first.

The Compose backup job now saves a matching `payroll_<timestamp>.tar.gz` alongside the database dumps. Encrypt the latest complete set before copying it off-device:

```bash
openssl rand -out "$HOME/fams-backup-key" 48
chmod 600 "$HOME/fams-backup-key"
node backup/secure-copy.mjs encrypt ./fams-backups ./encrypted-backups "$HOME/fams-backup-key"
```

Keep the key in a separate protected place, along with the original biometric key. The encrypted folder contains every database dump matching the latest payroll archive. To rehearse recovery, run `node backup/secure-copy.mjs decrypt ./encrypted-backups ./decrypted-backups "$HOME/fams-backup-key"` on an isolated host, then restore the database and extract the matching payroll archive into an empty staging folder. Copy it to the exports volume, verify each finalized export against its stored calculation hash and check snapshot totals before reopening payroll. The tool refuses a wrong key or altered file and leaves no completed plaintext output in that case. Backups are taken sequentially. A payroll close during backup requires reconciliation.

See [the reliability audit and emergency procedure](docs/reliability-audit.md) for tests and limitations.
