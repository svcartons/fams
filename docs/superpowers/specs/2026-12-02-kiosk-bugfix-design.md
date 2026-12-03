# Kiosk bug fixes: short design

## Intent
Make the floor kiosk record the right punch, once, without needing a reload or a tap.

**Not in scope:** better matching (closest-sample scoring, second-best margin, blur and brightness checks, enrollment changes), a new face engine, liveness detection, and the auto-pairing security issue (handled separately).

## Approaches
1. **Fix the bugs (picked).** Small change, keeps current enrollments.
2. **Bugs plus better matching.** Needs threshold tuning with real faces. Later.
3. **New face engine.** Most work, everyone re-enrolls. Later, if needed.

## Fixes

| # | Bug | Fix |
|---|---|---|
| 1 | Threshold slider labels reversed | Left is "Strict", right is "Lenient". Range 0.30–0.60. The kiosk also caps stored values at 0.60. |
| 2 | Worker punched again while still at the camera | Server ignores an automatic punch within **3 minutes** of that worker's last punch and reports "already recorded". Applies to live and offline-synced punches, not manual ones. The kiosk also requires the worker to leave the frame before punching them again. |
| 3 | Camera stuck after a failed punch | Show the failure as an overlay so the video stays on screen. |
| 4 | Scans overlap on slow tablets | Start the next scan only after the previous one finishes. |
| 5 | Long scan intervals never confirm | The two-match window grows with the scan interval. |
| 6 | Camera sleeps and needs a tap | After the idle timeout, keep the camera on and scan every 2 seconds; a face wakes it. Hiding the tab still stops the camera. |
| 7 | Night-shift check-out recorded as check-in | Only for workers on a shift that ends earlier than it starts: if their last event is an open check-in from the previous work day, less than **16 hours** old, record a check-out under that work day. |

## Trade-offs to check
- Fix 2: a real check-out less than 3 minutes after check-in is ignored.
- Fix 6: the tablet uses more power while idle.
- Fix 7: workers with no shift assigned keep today's behaviour. Past records are not corrected.

## Verification
- Automated checks for the punch rules (fixes 2 and 7) and the threshold cap and confirmation window (1, 5).
- Type check and build of both apps.
- Fixes 3, 4 and 6 and real recognition need a run on a camera. Anything not tried on a tablet will be reported as untested.

## Left to the builder
Code structure and on-screen wording.
