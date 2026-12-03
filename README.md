# Factory Attendance Management System (FAMS)

Face-recognition attendance and wage calculation for a factory floor. Workers punch in and out at a browser kiosk; staff manage workers, corrections, reports and payroll from a web dashboard.

For Docker deployment on a factory PC, see [START.md](START.md).

## Features

- **Floor kiosk** (`/kiosk`): browser-based face recognition, installable as a PWA, with an optional offline punch queue.
- **Today view**: live status per worker, updated over Socket.IO.
- **Workers**: directory, shift assignment, and multi-sample face enrollment.
- **Reports**: daily attendance, month summary and salary calculation, with per-day hour overrides.
- **Payroll**: daily wage plus hourly overtime rate, rounding rules, weekend/holiday multipliers on the daily wage, tax rate, and exports that can be finalized to lock a period.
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

### Lunch, long shifts and refused punches

- **Lunch:** tap **Lunch**, then face the camera. The next normal scan ends lunch. The actual time away is not paid (switch off under Settings → "Don't pay lunch time"). Tea breaks are paid.
- **Hours:** up to 10 hours are normal time and the rest is overtime, paid at each worker's overtime rate. Settings saved before this default keep their old values until changed.
- **After midnight:** a scan up to 16 hours after check-in checks out of that shift, on the date it started. After 16 hours the shift is flagged as forgotten and the next scan starts a new one.
- **Flagged for review:** forgotten check-out, a shift over 14 hours, lunch over 2 hours, a second lunch, an offline punch that arrived after later ones, and a kiosk time more than 1 hour old (72 hours for offline punches).
- **Refused:** deactivated workers, repeated punches and other punches the server cannot take are written to the audit log. The kiosk lists refused offline punches under "not accepted".

After the idle timeout (default 30 seconds) with no face, the kiosk goes to sleep: the camera turns off and the screen goes black. Only a double-tap wakes it, so people walking past are not punched. Switching away from the kiosk tab also puts it to sleep. The display stays on for **Screen off after** minutes (default 5) and is then left to the tablet to turn off. Browsers only allow this on HTTPS. Over plain HTTP the tablet's own screen timeout decides instead, and it only counts touches, not faces: a short timeout can turn the display off while workers are scanning, which puts the kiosk to sleep mid-queue. Over HTTP, set the tablet's timeout to cover your busiest stretch (30 minutes, for example), or serve FAMS over HTTPS.

### Live check

Blinks are measured with Google's MediaPipe face model (about 18 MB, served by this site and downloaded when a kiosk first starts the check); face recognition uses face-api.js.

Before a punch, the worker blinks a random number of times (1–5, exactly) and then turns their head twice, each turn randomly left or right, all within 15 seconds. The kiosk keeps identifying the face while it is straight on, and once more at the end, so a photo cannot be swapped for a helper's face. A pass within 10 minutes of a failure is flagged for review. After three failed attempts the punch is refused, the worker waits 30 seconds, the refusal is written to the audit log with a photo, and an alert is sent if notifications are on. Refusals made while the tablet is offline are shown but not logged. Switch it off under Settings → AI & Kiosk.

### Punch photos and review

Every punch stores a small encrypted photo for 60 days (`snapshot_retention_days`). A punch that passed only after retries, or whose face match was close to the limit, **still counts** and is listed under **Review** for admins and supervisors. Accepting clears the flag. Rejecting needs a reason, removes the punch and keeps its photo until it expires; fix an unbalanced day under Corrections. A flagged punch nobody reviews is accepted when its photo expires. Tell workers that punches are photographed.

### Settings

Under Settings → AI & Kiosk: match threshold, detector model, scan interval, retries, multiple-face warning, live check, punch photo retention, camera resolution, idle timeout, screen-off time and offline queue.

### Known limitations

- The live check stops photos and recorded videos, but not a worker helping someone over a live video call. Only the photo review catches that.
- The blink and turn thresholds have not yet been tuned on real tablets.

## Work dates

Work dates are computed in IST. A check-out within 16 hours of checking in is counted on the day the shift started. With `midnightAlgo` on (default) a new work day starts at midnight; with it off, at 06:00. For night shifts without an assigned overnight shift, turn it off.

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
cd frontend && npm test   # kiosk rules, live check, lunch and offline queue (Node 22.18 or newer)
```

GitHub Actions runs both, plus the frontend build, on every pull request.

## Deployment notes

- `frontend/vercel.json` points at a specific backend URL; change it for your own deployment.
- Some settings are stored but not enforced: see [docs/SETTINGS_DEFERRED.md](docs/SETTINGS_DEFERRED.md).

## License

MIT, see [LICENSE](LICENSE). Third-party components are listed in [ATTRIBUTIONS.md](ATTRIBUTIONS.md).
