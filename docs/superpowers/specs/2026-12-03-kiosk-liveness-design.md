# Kiosk live check and punch photo review — design

## Why

Workers must not be able to punch for someone else by holding a phone photo, a printed photo, a recorded video or a live video call up to the kiosk. Two layers handle this:

1. **Live check at the kiosk:** a random blink-and-turn challenge that a photo or a pre-recorded video cannot follow. It blocks most attempts on the spot.
2. **A photo of every punch, with supervisor review:** this catches what the live check cannot, chiefly a friend on a live video call with the real worker. Suspicious punches are flagged, and a supervisor accepts or rejects them. Knowing that every punch is photographed also deters people from trying.

## Goals

### Live check

After the kiosk recognises a worker, and before it records the punch, it shows a random challenge:

1. **Blink N times.** N is random from 1 to 5, with a live counter ("Blink 3 times — 1 of 3"). The count must be exact: a blink past N fails the attempt.
2. **Two head turns in a row.** Each turn is randomly left or right, so the four orders are LL, LR, RL and RR. A big arrow shows each direction, and "left" means the worker's own left. Turning clearly the wrong way fails at once.

The rest of the check:
- **Time limit:** the whole challenge must finish within **15 seconds**. A real worker needs about 6–9.
- **Same person:** the punch is recorded only if the challenge passes and it is still the same person (see "How the live check works").
- **A failed attempt** shows "Try again" with a new random challenge.
- **Three failures in a row** refuse the punch:
  - the screen shows "Couldn't confirm. Please see your supervisor";
  - an audit entry "Live check failed" is written, with a photo (see below);
  - a webhook alert is sent if it is switched on.
- **Settings:**
  - **Require blink and head turn** (`ai_liveness_enabled`, default `true`) under Settings → AI & Kiosk.
  - Alert switch **Failed live check** (`notif_spoof_attempt`, default `true`).

### Punch photos

- **What is taken:** every punch the kiosk records, and every refused punch, stores one small photo.
  - It is a JPEG, 320 px wide at quality 0.7, about 20–30 KB.
  - It is taken from the video frame at the end of the challenge, or at the match when the live check is off.
- **Encryption:** photos are stored encrypted with the existing biometric key, using `encryptBiometric`.
- **Retention:** photos are kept for **60 days** (`snapshot_retention_days`, default `60`) and then deleted by the daily maintenance job.
- **Notice:** the kiosk shows a small line: "Punch photos are kept for 60 days."
- **Offline punches** keep their photo in the device queue and upload it with the sync.

### Flagging and review ("count, then review")

- **Flagged punches still count:** a flagged punch is recorded and counts in attendance and payroll at once. It also gets a `needs review` flag with its reasons.
- **Flag reasons:**
  - **Passed after retries:** the live check passed only after 1 or more failed attempts.
  - **Borderline match:** the face distance was within 0.05 of the match limit.
  - (Punches taken with the live check switched off are marked "live check off" for information, but are **not** flagged. Otherwise every punch would wait for review.)
- **Review page:** a new dashboard page, **Punch review**, for admins and supervisors. It shows each flagged punch:
  - the punch photo next to the worker's enrolled photo;
  - the worker, the time, the device and the reasons;
  - an **Accept** button, which clears the flag;
  - a **Reject** button, which asks for a reason and deletes the punch. The photo is kept as evidence: it is unlinked from the event and marked `rejected`, with the worker and time kept.
  - It also lists refused punches, for information only.
  - A filter shows all photos for a worker and a date, for disputes.
- **Rejecting a punch:**
  - Every accept and reject is written to the audit log.
  - The day may then look unbalanced, for example a check-out with no check-in. It then shows up the way a missed punch does today, and the supervisor fixes it with the existing manual corrections.
- **Badge:** the navigation shows a count of punches waiting for review.

## Non-goals

- Automatic detection of phone screens in photos. The face models cannot do this reliably.
- Holding flagged punches back from attendance until they are approved.
- Any change to enrollment.

## Approaches considered

| Decision | Chosen | Alternative and why not |
|---|---|---|
| Where the live check runs | On the tablet | On the server: slower, breaks offline punching, little gain while only a paired kiosk can punch |
| Turns | Two random left/right turns | One turn: slightly faster, but a pre-recorded clip is easier to fake; up/down: hard to measure reliably and awkward to do |
| Photos | Every punch, 60 days, encrypted | Failures only: misses the live-video-call case, which only a person looking at the photo can catch |
| Flagged punches | Count, then review | Hold until approved: honest workers would be missing from attendance while supervisors catch up |
| Photo storage | Database table, encrypted | Files on disk: would need a new Docker volume and its own backups; the database is already backed up |

## How the live check works

- **Detection:** it uses the 68 face points the kiosk already computes. While a challenge runs, the kiosk scans about every 100 ms, with landmarks and no descriptor.
- **Blink:**
  - The kiosk takes the eye-openness ratio (eye aspect ratio from points 36–47) over the first ~0.5 s as the open-eye baseline.
  - A blink is the ratio dropping below 70% of the baseline and coming back above 85%.
  - After the Nth blink, the kiosk waits about 0.8 s to catch extra blinks.
- **Turn:**
  - The measure is the horizontal offset of the nose (point 30) from the middle of the eyes, relative to the eye distance, compared with the starting pose.
  - The worker must turn the asked way, then come back near the centre before the second turn.
  - The direction accounts for the mirrored video.
- **Same person:**
  - The face box centre may move less than half the face width between scans.
  - Losing the face for more than 1 second fails the attempt, and so does more than one face.
  - At the end, the kiosk computes one descriptor and checks it still matches the same worker.
  - A passing challenge replaces the existing two-scan confirmation.

## Data and API

- **`AttendanceEvent`** gets new fields:
  - `reviewStatus`: `none`, `pending` or `accepted`, default `none`;
  - `reviewReasons`, a string;
  - `livenessAttempts`, an integer.
- **New model `PunchSnapshot`:**
  - `id`;
  - `eventId`, unique and optional: null for refused and rejected photos; set to null if the event is deleted;
  - `workerId`;
  - `kind`: `punch`, `refused` or `rejected`;
  - `takenAt`;
  - `image`, encrypted;
  - `deviceIp`;
  - `createdAt`.
- **Kiosk routes, added to the kiosk-token allowlist:**
  - `POST /api/attendance` and `POST /api/attendance/bulk-sync` accept optional `snapshot` (a base64 JPEG), `livenessAttempts`, `matchDistance` and `livenessEnabled`. The server works out the flag reasons.
  - New `POST /api/attendance/liveness-failed` takes `{ employeeCode, reason, snapshot }`. It stores the refused snapshot, writes an audit entry and sends the alert.
- **Staff routes** (admin and supervisor):
  - `GET /api/review`: flagged pending punches, plus refused ones;
  - `GET /api/review/photos?workerId&date`;
  - `GET /api/review/snapshot/:id`: the decrypted image;
  - `POST /api/review/:eventId/accept`;
  - `POST /api/review/:eventId/reject` with `{ reason }`.
- **Size:** a photo adds about 40 KB per request. That is within nginx's 2 MB limit and the backend's 1 MB JSON limit, but only if the offline sync sends batches of at most 10 events (see below).

## Decisions settled during review

These were open questions from a builder's read of this design. Each is my call, so check it while reading:

1. **Offline sync:**
   - The queue uploads in batches of 10 events, so each request stays under the backend's 1 MB JSON limit.
   - If the device store gets close to full, the oldest queued photos are dropped first. Punches are never dropped.
2. **Refused punches while offline:** they are queued as a new entry type, `refused`, and sent with the next sync. The audit entry and alert then arrive late, marked with the original time.
3. **Reject:** it deletes the punch but keeps the photo (`kind: rejected`), so disputes still have the evidence. Events do not get a `rejected` status; deletion keeps reports and payroll simple.
4. **Punches the server does not record:**
   - **Duplicate within 3 minutes:** the photo is dropped, because the earlier punch already has one.
   - **Turned away ("already checked-in") or skipped in bulk-sync:** the photo is dropped.
5. **Retention:**
   - All photos follow the 60-day rule, refused and rejected ones included.
   - A punch still `pending` when its photo expires is auto-accepted, with the audit note "accepted: photo expired unreviewed".
   - The existing 15-minute maintenance job does the clean-up.
6. **Live check off:** it is recorded on the punch for information, but does not flag the punch (see "Flag reasons").
7. **Enrolled photo:** the review page uses `Worker.avatarPhoto`. When there is none, it shows the worker's most recent accepted punch photo, labelled "Earlier punch". When there is no photo at all, it shows "No reference photo".
8. **Three failures in a row:**
   - **Counter reset:** the counter starts again when the worker leaves the frame for more than 3 s or a different worker is recognised.
   - **After a refusal:** that worker cannot try again for 30 s.
   - **Alerts:** at most one webhook alert per worker per 10 minutes. Audit entries are always written.
9. **Borderline match:** the kiosk sends the threshold it used. The server flags a punch when its distance is greater than that threshold minus 0.05.
10. **Audit entry for a refused punch:** it references the `PunchSnapshot` id. Photos are viewed only on the review page.

## Left to the builder

- Final thresholds, tuned on test footage: the blink ratio, the turn offset and the box-jump limit.
- The look of the challenge prompts, the counter, the arrows and the review page, matching the existing styles.
- Whether HR also gets review access. Default: admin and supervisor only.
