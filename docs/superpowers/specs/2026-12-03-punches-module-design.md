# Punches module, punching rules and lunch button — design

## Why

Punch recording is spread over `routes/attendance.ts` (about 466 lines) and several `utils` files, and live punches and offline sync follow different rules. Reading the code turned up cases that give wrong hours or lose punches. The factory also wants lunch timed by a button instead of a fixed deduction.

## Approaches

1. **Move first, then change the rules (chosen).** The move changes no behaviour, so a broken rule later can only come from the rule PR. Costs one extra PR.
2. **Fix while moving.** Fewer PRs, but a difference after deploy could come from either, and the move could not be checked against the old behaviour.
3. **Fix in place, no module.** Smallest diff now, but live and offline sync would keep two copies of the rules.

## Delivery

| PR | Content | Behaviour |
|---|---|---|
| 1 | Punch logic moves to `backend/src/modules/punches` | unchanged |
| 2 | Punching rules, shift-based pay, forgotten check-out flag, Lunch button | changes |

Web addresses stay the same. See "Database and delivery" for the one database addition.

## Kiosk Lunch button removed

After the first day of use, the Lunch button was taken off the kiosk. The factory takes lunch together from 1:00 to 1:30 and nobody scans for it. A worker who stays checked in is paid through it, so the system needs no lunch time of its own. The server keeps its lunch rules for punches already recorded or queued offline and for corrections added by hand. The Lunch button parts of this design no longer apply.

## Change after review

The first build used one rule for everyone: any scan within 16 hours of check-in was a check-out, and overtime began after 10 hours. The review showed that one stray evening scan then turns every following day upside down and overpays it. The factory replaced both rules with the shift-based rules below.

| Option | Trade-off |
|---|---|
| **Shift cycle (chosen)** | Follows each worker's assigned shift; needs shifts assigned and a small database addition |
| Plain 16 hours plus supervisor repair tools | Smaller change, but wrong pay until someone notices |

## Rules agreed with the factory

### Pay follows the shift
- Time inside the worker's assigned shift is **normal** time. Time before it starts or after it ends is **overtime**, whenever the worker came.
- Working the whole shift earns the full daily wage; less normal time earns proportionally less.
- Overtime is paid at each worker's own overtime rate.
- A worker with no shift assigned is treated as **9 am to 5 pm**.
- Moving a worker to another shift does not change past days: each check-in keeps the shift times it was made under.

### Lunch and tea
- The worker taps **Lunch**, then scans. On return a normal scan records "lunch ended".
- **30 minutes of lunch per shift are paid.** Lunch beyond that is not.
- Tea breaks are paid. No button.

### The shift cycle
- A shift can be checked out until **3 hours before the worker's next shift starts** (6 am for a 9 am shift, 5 pm for an 8 pm shift). A later scan starts a new day, and the unfinished one is flagged for a supervisor.
- A shift running **over 16 hours** still counts and is flagged.
- **Deactivated worker:** the punch is refused and logged.

### Examples (shift 9 am to 5 pm, ₹800 a day, no lunch unless said)

| Comes | Leaves | Normal | Overtime | Note |
|---|---|---|---|---|
| 9:00 | 17:00 | 8 h | 0 | ₹800 |
| 9:00 | 17:00, 30 min lunch | 8 h | 0 | ₹800 |
| 9:00 | 17:00, 45 min lunch | 7¾ h | 0 | ₹775 |
| 12:00 | 20:00 | 5 h | 3 h | |
| 7:00 | 17:00 | 8 h | 2 h | |
| 18:00 | 21:00 | 0 | 3 h | |
| 9:00 | 02:00 next day | 8 h | 9 h | flagged, over 16 h |
| 9:00 | no scan before 06:00 next day | | | flagged, forgot to check out |

## Lunch cases

- More than 2 hours of lunch: the return is flagged.
- The 30 paid minutes apply to lunch taken inside shift hours, once per shift in total. Lunch during overtime is not paid.
- Lunch not tapped: the worker's check-out and check-in already leave the gap uncounted.
- Lunch tapped by mistake: scan again after the 3-minute cooldown.
- Lunch twice in a shift: they share the 30 paid minutes and the second is flagged.
- Never returns: the shift is flagged as a forgotten check-out. Time worked before lunch is counted; the lunch is not paid.
- Lunch tapped without a check-in: refused.

## Edge cases fixed in PR 2

| Case | Rule |
|---|---|
| Night worker checks out after midnight and is back, or arrives late after midnight | stays on the shift's date |
| Offline punch arrives after later punches | recorded and flagged |
| Same punch type twice in a row | refused, both live and offline |
| Two requests for one worker at once | handled one at a time |
| Punch the server can never accept | logged; the kiosk keeps it in a "not accepted" list and stops resending |
| Kiosk clock wrong (online punch more than 1 hour old, offline more than 72 hours old) | flagged |
| Server refuses a live punch | the kiosk shows the reason and does not queue it |
| Manual correction would give two check-ins or check-outs in a row | approval refused |
| Correction for a check-out after midnight | goes on the shift's start date |
| Missed check-out alert | uses Indian time and the shift each person is actually in, including overnight |
| Live board after midnight | a shift that is still open shows as checked in |

## Flags

Flagged punches still count, as in punch review today. New reasons: `no_checkout`, `long_shift` (now over 16 hours), `long_lunch`, `second_lunch`, `out_of_order`, `old_time`, and `unclear_checkout` (added after the second review: after checking out once, a worker's later check-out falls within 6 hours of the next shift, so it may really be the next day's arrival).

## Calls made in this design (change any you disagree with)

- **Which day a check-in belongs to:** it is that day's shift from **6 hours before** its start until 18 hours after. So a 9 am worker arriving at 4 am is early for today; a night worker arriving at 1 am is late for last evening. An unfinished earlier shift that may still be checked out takes the scan first.
- The paid lunch length is the existing "Lunch Break Duration" setting, default 30, shown again under Settings. The "Don't pay lunch time" switch, turned off, pays all lunch.
- The "Standard Daily Work Hours" box and the "Midnight Rollover" switch are removed: the shift now decides both. "Daily Overtime Threshold" (10) stays only as the point for the long-day alert.
- Pay is still rounded to the nearest 15 minutes, as set today; there is no separate grace period for lateness.
- Weekend and holiday multipliers are unchanged.
- Days recorded before this change use the worker's current shift.
- A check-in added by hand for a day with no punches takes the shift of the worker's recorded check-ins around that date (within 14 days) when they agree; otherwise whichever of those and the current shift starts closest to the added time.
- Tapping Lunch again on return also ends lunch.
- The Lunch selection expires after 20 seconds.
- A punch made offline by a worker who was deactivated before it synced is refused too; the audit entry holds its time so it can be added by hand.
- Approving a check-out correction clears the forgotten check-out flag.
- A correction that would leave two check-ins or two check-outs together is refused. To add a missed gap in the middle of a shift, add a lunch-break correction, then a check-in.
- The kiosk's "not accepted" list drops entries after 7 days; the audit log keeps them.

## Database and delivery

- One addition: each attendance event gets two optional fields holding the shift's start and end times. Nothing existing is changed or removed.
- The changed rules are built on top of the work already done. The rules and the Lunch button then ship together as **one PR** after the move, so the old 16-hour rule never reaches the live site.

## Not included

Self-approval of corrections (with the payroll work), spoofing with video, and detecting a wrong kiosk clock in the future beyond today's 5-minute refusal.
