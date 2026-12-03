# Punches module, punching rules and lunch button — design

## Why

Punch recording is spread over `routes/attendance.ts` (about 466 lines) and several `utils` files, and live punches and offline sync follow different rules. Reading the code turned up cases that give wrong hours or lose punches. The factory also wants lunch timed by a button instead of a fixed deduction.

## Approaches

1. **Move first, then fix, then add lunch (chosen).** Three PRs. The move changes no behaviour, so a broken rule later can only come from the rule PR. Costs one extra PR.
2. **Fix while moving.** Fewer PRs, but a difference after deploy could come from either, and the move could not be checked against the old behaviour.
3. **Fix in place, no module.** Smallest diff now, but live and offline sync would keep two copies of the rules.

## Delivery

| PR | Content | Behaviour |
|---|---|---|
| 1 | Punch logic moves to `backend/src/modules/punches` | unchanged |
| 2 | Punching rules, hours, forgotten check-out flag | changes |
| 3 | Lunch button on the kiosk | new |

Web addresses and the database schema stay the same in all three.

## Rules agreed with the factory

- **Hours:** up to 10 hours in a shift are normal time; anything beyond is overtime. `standardWorkHours` and `overtimeThreshold` are both 10. Overtime is paid at each worker's own overtime rate.
- **Leaving after midnight:** a scan within **16 hours** of check-in is the check-out for that shift and belongs to the day the shift started. This applies to day and night shifts.
- **Forgot to check out:** after 16 hours the shift is flagged for a supervisor. The next scan starts a new shift.
- **Deactivated worker:** the punch is refused and logged.
- **Lunch:** the worker taps **Lunch**, then scans. On return a normal scan records "lunch ended". Pay subtracts the **actual** lunch time.
- **Tea breaks:** paid. No button.

## Lunch cases

- More than 2 hours of lunch: the return is flagged.
- Lunch not tapped: the worker's check-out and check-in already leave the gap uncounted.
- Lunch tapped by mistake: scan again after the 3-minute cooldown.
- Lunch twice in a shift: both are subtracted and the second is flagged.
- Never returns: the shift is flagged as a forgotten check-out. Time worked before lunch is counted.
- Lunch tapped without a check-in: refused.

## Edge cases fixed in PR 2

| Case | Rule |
|---|---|
| Night worker checks out after midnight and is back within 2 hours | stays on the shift's start date |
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

Flagged punches still count, as in punch review today. New reasons: `no_checkout`, `long_shift`, `long_lunch`, `second_lunch`, `out_of_order`, `old_time`.

## Calls made in this design (change any you disagree with)

- `long_shift`: a check-out more than **14 hours** after check-in is flagged. This catches a day worker who forgot to check out and scanned early next morning, which the 16-hour rule would otherwise pay in full.
- Tapping Lunch again on return also ends lunch.
- A shift counts as forgotten only after **more than** 16 hours; exactly 16 hours is still a check-out.
- Approving a check-out correction clears the forgotten check-out flag.
- A correction that would leave two check-ins or two check-outs together is refused. To add a missed gap in the middle of a shift, add a lunch-break correction, then a check-in.
- The kiosk's "not accepted" list drops entries after 7 days; the audit log keeps them.
- The Lunch selection expires after 20 seconds.
- The "Deduct break durations" setting now decides whether the actual lunch time is subtracted. The fixed tea and lunch duration settings no longer affect pay.
- A punch made offline by a worker who was deactivated before it synced is refused too; the audit entry holds its time so it can be added by hand.

## Not included

Self-approval of corrections (with the payroll work), spoofing with video, and detecting a wrong kiosk clock in the future beyond today's 5-minute refusal.
