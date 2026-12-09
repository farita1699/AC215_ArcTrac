# Live coaching: speed by device

Live coaching runs the pose model in the browser. It asks for 15 tracked frames per second, the rate at which the CV service samples a recording, so the model has about 67 ms for each frame. This page records how close each device gets. Only the laptop rows are measured so far; the phone rows are to be filled in.

## How it is measured

The benchmark page in [`frontend/spike`](../../frontend/spike) is separate from the app. It runs the pose model on a camera or on a test clip while the picture is also being recorded, as live coaching does, once for each of four configurations: the `full` and `lite` models, each on the graphics card (GPU) and on the processor (CPU). The app ships `full`, tries the graphics card first and falls back to the processor.

| Column | Meaning |
|---|---|
| Set-up ms | Loading the runtime and the model and building the tracker. The first row of a run also fetches the runtime; later rows find it in the cache. |
| First frame ms | The first frame, which includes compiling shaders and warming up. |
| Median, 95%, max ms | Time inside the model for one frame, after a 1.5 s warm-up. |
| Tracked per s | Frames the model finished per second, with the cap of 15 on. |
| Stalls | Gaps of more than 150 ms between two tracked frames. |

## Measured

Laptop: MacBook Air (Apple M2, 8 cores, 8 GB), Chrome 158 without a window, graphics through ANGLE Metal, `@mediapipe/tasks-vision` 1.3.0. Source: a 1920×1080 clip of one person at 30 frames per second, 30 s per configuration, recording on (H.264 MP4), cap of 15 on. Measured 2026-12-09 with `node spike/headless.mjs --seconds 30`.

| Device | Browser | Model | Runs on | Set-up ms | First frame ms | Median ms | 95% ms | Max ms | Tracked per s | Stalls |
|---|---|---|---|---|---|---|---|---|---|---|
| MacBook Air M2 | Chrome 158 | full | GPU | 240 | 379 | 21.4 | 25.2 | 26.3 | 14.8 | 0 |
| MacBook Air M2 | Chrome 158 | lite | GPU | 76 | 252 | 20.1 | 22.5 | 23.2 | 14.1 | 0 |
| MacBook Air M2 | Chrome 158 | full | CPU | 85 | 148 | 30.4 | 32.6 | 33.5 | 14.4 | 0 |
| MacBook Air M2 | Chrome 158 | lite | CPU | 67 | 100 | 23.8 | 25.2 | 26.9 | 14.5 | 0 |
| iPhone (model, iOS version) | Safari | full | GPU | | | | | | | |
| Android phone, recent (model) | Chrome | full | GPU | | | | | | | |
| Android phone, older or low-cost (model) | Chrome | full | GPU | | | | | | | |
| Android phone, older or low-cost (model) | Chrome | full | CPU | | | | | | | |

On this laptop every configuration keeps the full rate with a third to a half of the frame budget, on the processor as well. A laptop says little about a phone, which is the device most patients will use.

Not timed, but run once: the same laptop with the graphics card switched off and WebGL drawn in software (`--disable-gpu --enable-unsafe-swiftshader`). Live coaching started and counted the three repetitions of the clip. With no WebGL at all it cannot run: the library puts each camera frame into a WebGL texture before the model reads it, also when the model runs on the processor. The app checks this before asking for the camera and says so.

## Measuring a phone

1. On the computer, in `frontend/`: `npm run spike:setup` (once; copies the runtime and both models into `spike/public/`), then `npm run spike:https`.
2. On the phone, on the same network, open `https://<the computer's address>:5175/spike/` and accept the certificate warning once.
3. Choose *Front camera* and *30* seconds, leave both boxes ticked, stand in the picture and press *Run all four*. For heat, repeat with *120*.
4. Press *Copy results* and add the rows above, with the phone's model and system version.
5. Stop the server on the computer.

## Reading the result

A proposed rule, to be settled once phones are measured: a device is fast enough when `full` keeps 12 or more tracked frames per second with a median below 60 ms and no more than a few stalls in 30 s. The tracker works from the time of each frame, so a lower rate does not shift the angles. It makes the smoothing window (the last five frames, none older than 0.5 s) cover more time, which rounds off the top of a quick repetition; below 10 frames per second the window holds fewer than five frames and the angle gets noisier. If common phones fall short on `full` but pass on `lite`, the model can be chosen by device; if they fall short on both, the app needs a notice that points to recording without coaching. Neither exists yet: there is no check in the app that warns on a slow device.
