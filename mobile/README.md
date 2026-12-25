# FAMS native face trial (Android)

A test app only. It does not sign in, send anything or save faces after it closes.

## Results, 25 Dec 2026 (on a Mac, not yet on a phone)

| Check | Result |
|---|---|
| Face model alone, 25 people, web (Chrome) against converted | Middle 0.005, worst 0.009; 0 of 300 match decisions changed at 0.55 |
| All steps, 24 test pictures, main detector | Same faces found; middle 0.003, worst 0.127 |
| All steps, fast detector | Same faces found (11); middle 0.003, worst 0.099 |
| Same face points given to both | Worst 0.005 |
| Web-style crop moved by one pixel, same model | Middle 0.106: this explains the larger differences above |
| Kotlin steps against the Python reference | Match to 0.00001 pixels |

The full pictures are edited copies of one public-domain NASA portrait; the 25 people are small
grey pictures from scikit-image. Real people, cameras, blinks and speed are **not tested**.
The Android code that uses the camera and models has **not been compiled** yet.

## Next

1. Install the Android SDK (its licence must be accepted), then `npx expo run:android --variant release`.
2. On the phone: Compare with web, Save a face, Check in, Speed test.
3. iPhone version: not started.

Before any public release: MediaPipe's Android library contains usage logging to Google. Check what
it sends and turn it off or disclose it.

## Make the models again

`python tools/convert_models.py ../frontend/public/models modules/face-kit/android/src/main/assets`
(needs TensorFlow 2.22), then copy `face_landmarker.task` from the same web folder.
`make_pictures.py`, `web_results.mjs` and `compare_web.py` repeat the comparison; `web_results.mjs`
has this Mac's folder path in it.
