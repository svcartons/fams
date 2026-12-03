# Kiosk sleep and double-tap wake — design

## Why

The floor tablet runs the browser kiosk all day. When no one is using it, it should:

- save the tablet's battery and screen
- keep the camera off
- not record punches from people walking past

## Goals

- After the kiosk idle timeout with no face and no punch, the kiosk goes to sleep:
  - the camera stream stops;
  - scanning stops;
  - a black screen shows "Double-tap to start".
- Only a double-tap wakes it. A face does not wake it, and neither does a single tap.
- Once it is asleep, the display stays on for a set time (new setting, default 5 minutes). After that the kiosk stops holding it on, so the tablet can turn the display off.
- Switching away from the kiosk tab also puts it to sleep. Coming back keeps it asleep until someone double-taps.

## Non-goals

- Switching the display off directly. A web page cannot do this; it can only stop keeping the screen awake.
- Any change to matching, punch rules, offline queueing or syncing.

## Approaches considered

| Approach | Upside | Downside |
|---|---|---|
| Black screen only | First double-tap always works | Display stays lit; least saving |
| Let the tablet turn the display off at once | Most saving | An extra tap every time; lock screen can appear |
| **Both, with a timer (chosen)** | Fast wake at shift change; display off when the floor is quiet | One more setting |

## Design

### States

- The existing `idle` status becomes **sleeping**.
- The slow-scan "dozing" mode goes away.
- While awake, every face seen and every punch restarts the idle timer.
- When the timer runs out, the kiosk calls `stopCameraAndScan()` and moves to sleeping.
- The face list refresh and the offline sync keep running while asleep; they already include `idle`.

### Double-tap

- Two `pointerdown` events on the sleep screen count as a double-tap when they are at most 400 ms and 60 px apart.
- This check is a pure function, `isDoubleTap(prev, next)`, in `kioskRules.ts`, so it can be tested.
- The sleep screen uses `touch-action: manipulation` so the browser does not zoom on a double-tap.
- On wake, the kiosk shows "Starting camera…" until the stream is running, then scans as it does today.

### Keeping the display on

- The kiosk uses the Screen Wake Lock API.
- It holds the wake lock while awake, and for `kiosk_screen_off_min` minutes after it falls asleep; then it releases it.
- When the tab becomes visible again, it requests the wake lock again, because the browser drops it when the tab is hidden.
- A value of `0` releases the lock as soon as the kiosk sleeps.
- **Constraint:** browsers only allow the wake lock on HTTPS or localhost. The Docker setup serves plain HTTP on the LAN, so there the call fails quietly and the tablet's own screen timeout applies instead.
  - The Settings hint says so.
  - The README tells installers to set the tablet's screen timeout to about 5 minutes, which gives the same result without HTTPS.

### Settings

- **Kiosk idle timeout** keeps its key, `kiosk_idle_timeout`. Its hint changes to "Sleeps after this many seconds without a face; double-tap to wake."
- New setting **Screen off after**, key `kiosk_screen_off_min`, default `5` (minutes).
  - It goes in `settingsDefaults.ts` and in `SystemSettings` in `client.ts`.

## Left to the builder

- The exact look of the sleep screen: near-black, with a small dim prompt and the clock, matching the kiosk styles.
- How the wake lock helper is structured, as long as failures are silent and it is released when the kiosk unmounts.
