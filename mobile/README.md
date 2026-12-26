# FAMS native face trial (Android)

A test app only. It does not sign in, send anything or save faces after it closes.

## Results, 25 and 26 Dec 2026 (on a Mac, not yet on a real phone)

| Check | Result |
|---|---|
| Face model alone, 25 people, web (Chrome) against converted | Middle 0.005, worst 0.009; 0 of 300 match decisions changed at 0.55 |
| All steps, 24 test pictures, main detector | Same faces found; middle 0.003, worst 0.127 |
| All steps, fast detector | Same faces found (11); middle 0.003, worst 0.099 |
| Same face points given to both | Worst 0.005 |
| Web-style crop moved by one pixel, same model | Middle 0.106: this explains the larger differences above |
| Kotlin steps against the Python reference | Match to 0.00001 pixels |
| The app on an emulated Android 10 phone, 8 comparisons with the web | 7 within 0.003; `frame_00` with the fast detector 0.0985, the same as on the Mac |

The full pictures are edited copies of one public-domain NASA portrait; the 25 people are small
grey pictures from scikit-image. Real people, cameras, blinks and speed are **not tested**.
The emulated phone also opened its pretend camera and correctly refused to save when no face was in view.

**Needs Android 9 or later**: MediaPipe 1.5.0 does not support older versions. Check the gate tablet.

Code shrinking is off. With it on, the app crashed when opened (it removed the start-up code of
androidx.work). Sort that out before a store release.

## Build it

Needs the Android SDK in `~/Library/Android/sdk`.

    npx expo prebuild --platform android --no-install
    cd android && ANDROID_HOME=~/Library/Android/sdk ./gradlew assembleRelease

The app lands in `android/app/build/outputs/apk/release/`. It is signed with a test key, not for stores.

## Next

1. On the gate tablet and a cheap phone: Compare with web, Open camera, Save a face, Check in, Speed test.
2. iPhone version: not started.

Before any public release: MediaPipe's Android library contains usage logging to Google. Check what
it sends and turn it off or disclose it.

## Make the models again

`python tools/convert_models.py ../frontend/public/models modules/face-kit/android/src/main/assets`
(needs TensorFlow 2.22), then copy `face_landmarker.task` from the same web folder.
`make_pictures.py`, `web_results.mjs` and `compare_web.py` repeat the comparison; `web_results.mjs`
has this Mac's folder path in it.
