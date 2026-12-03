# `@mediapipe/tasks-vision` 1.2.2 against 0.10.35

**Status: applied on 2026-11-12.** The owner accepted the recommendation: `package.json` pins
`@mediapipe/tasks-vision` to `0.10.35` exactly and the lockfile resolves it. The measurements below were taken before
the change, with 1.2.2 installed, and are kept as the record of why — and as the procedure for deciding again
(*Reproduce*, at the end). The `.task` model was not touched.

Question from the owner: limited telemetry to Google is acceptable *if* the current release is clearly better in
quality, stability or performance; otherwise prefer the release without it.

Everything here can be regenerated with `npm run bench:mediapipe` (`e2e/bench/`); the raw report lands in
`e2e/.artifacts/mediapipe-benchmark/`. The numbers below are from two complete runs on 2026-11-11 and 2026-11-12, on
two separate instances of the development sandbox.

## Verdict

| Criterion | 1.2.2 | 0.10.35 | Better |
| --- | --- | --- | --- |
| API used by FaceLab | compiles, 306 unit tests, build, 48 browser tests | the same, unchanged source | equal |
| Works with the current `face_landmarker.task` | yes | yes | equal |
| Landmarks on identical images (13 with a face, 2 without; CPU and GPU) | — | **bit-identical to 1.2.2** | equal |
| Repeatability | deterministic | deterministic | equal |
| Cold start (CPU, ms; 4 samples) | 353–419 | 330–359 | 0.10.35, by about 30 ms |
| First inference (CPU, ms) | 519–575 | 489–548 | equal within noise |
| Steady inference (CPU, median ms) | 73–82 | 71–76 | equal within noise |
| Re-creating a detector (CPU, ms) | 223–261 | 188–222 | 0.10.35, by about 40 ms |
| GPU delegate (software WebGL) | 2.8 s first, 320–335 ms steady | 2.8–2.9 s first, 325 ms steady | equal |
| Memory, whole browser after first inference (MB) | 762–765 | 742–748 | 0.10.35, by about 20 MB |
| WASM download | 13.9 MB (4.0 MB gzip), SIMD only | 10.6 MB (3.1 MB gzip), plus a non-SIMD build | 0.10.35 |
| GPU unavailable | fails at creation with a clear error | identical | equal |
| Requests to third parties | **usage report to Google** every 60 s and on close | **none** | 0.10.35 |
| Console noise when that host is unreachable | one failed-request error per detector | none | 0.10.35 |
| Still maintained | yes (1.2.3 appeared on 2026-11-11) | no further releases on this line | 1.2.2 |

**1.2.2 is not better in quality, stability or performance on anything this benchmark can measure, so the
recommendation is 0.10.35, pinned exactly.** Details, limits and what would change that are below.

## What was and was not measured

- **Machine:** development sandbox — 2 logical cores (Xeon 2.6 GHz), 4 GB, Linux x64; headless Chromium 153;
  WebGL through SwiftShader, i.e. **software rendering**. WASM SIMD available.
- **Model:** the same `face_landmarker.task` for both builds (float16, revision 1, SHA-256 `64184e22…bc9ff`). The
  model is not part of the npm package; neither build ships or changes it.
- **Images:** 15 renders of one 3D head scan, 1024 × 1024 — yaw 0, ±15, ±30, ±45, ±60, 75, 90; pitch ±20; roll ±20.
- **Protocol:** a new browser for every run; builds alternate in order between rounds; options exactly as
  `src/lib/detection.ts` passes them; 30 timed inferences after a warm-up, then 100 more; 130 s of idle watching for
  network traffic.

Limits that matter for the conclusion:

- **No photograph was used.** "Identical output" was shown on renders. Because the outputs are identical to the last
  bit on every image and both delegates, a difference on photographs would be surprising — but it has not been
  observed either way. `FACELAB_REAL_PHOTOS=/folder npm run bench:mediapipe` adds your photographs to the comparison.
- **No real GPU.** GPU timings are software rendering and say nothing about real hardware. 1.2.0 changed the GPU
  path ("run face blendshapes on CPU when using the GPU delegate"); whether that helps or hurts on a real GPU is
  unknown. Re-run with `FACELAB_E2E_GPU=hardware` on a machine that has one.
- **One browser engine, one machine class.** No Safari, no Firefox, no phone.
- **Memory is coarse.** `performance.measureUserAgentSpecificMemory()` is not available in this headless build, so
  the figure is the resident memory of the whole browser process tree, not of the page.
- **1.2.3 was published while this was being written** and is not covered.

## 1. API and compatibility with FaceLab

- FaceLab uses `FilesetResolver.forVisionTasks`, `FaceLandmarker.createFromOptions`, `detect`, `close`, and reads
  `faceLandmarks`, `faceBlendshapes`, `facialTransformationMatrixes`. The declarations of `FaceLandmarker`,
  `FaceLandmarkerOptions`, `FaceLandmarkerResult`, `VisionTaskOptions`, `Classifications`, `Category`, `Matrix`,
  `ImageProcessingOptions` and `ImageSource` are **textually identical** in the two builds (comments removed).
- Differences in declarations FaceLab touches, none of which it uses:
  - `NormalizedLandmark.presence?` exists only in 1.x. For the face model it is **not filled**: every vertex comes
    back with `visibility` 0 and no `presence`, in both builds. It does not help with the visibility problem.
  - `FilesetResolver.isSimdSupported()` exists only in 0.10.35; 1.2.2 has `forDecisionTasks`,
    `forRetrievalTasks`, `forLiteRtLmTextTasks` instead.
  - `TaskRunnerOptions.baseOptions` has the same shape under another type name.
- Elsewhere in the package: 60 exported declarations against 55; 1.x adds the "legacy" interactive segmenter types.
- **Verified on a scratch copy with `0.10.35` installed and no source change:** typecheck clean, 306 unit tests,
  production build, and the browser suite. The dependency in this repository was not touched.

## 2. Model and WASM files

- Both builds load the current model and produce 478 vertices, 52 blendshapes and a transformation matrix.
- 0.10.35 ships six WASM files (SIMD, non-SIMD, module variants); 1.2.2 ships four — its release notes say the
  non-SIMD build was removed, so 1.2.2 needs WebAssembly SIMD (not tested: the test browser has SIMD).
- `vision_wasm_internal.wasm`: 13.9 MB (4.0 MB gzip) in 1.2.2, 10.6 MB (3.1 MB gzip) in 0.10.35. The JavaScript
  bundle is about 0.15 MB in both.
- **Switching versions needs care with `public/mediapipe/wasm`.** The folder is filled by the project's
  `postinstall`. `npm install @mediapipe/tasks-vision@<version>` does *not* run it, which leaves the previous
  version's WASM next to the new JavaScript. Run `npm ci` (or `node scripts/sync-mediapipe.mjs`) after a version
  change. The script now empties the folder first, so files of another version cannot survive.

## 3. Output on identical images

| Image | 1.2.2 | 0.10.35 | Largest distance between the two builds |
| --- | --- | --- | ---: |
| yaw 0, ±15, ±30, ±45, ±60; pitch ±20; roll ±20 (13 images) | face, 478 points, 52 blendshapes | the same | **0.000 px** — every coordinate and the matrix identical |
| yaw 75, yaw 90 | no face | no face | — |

The same on the CPU and on the GPU delegate. The two builds compute the same thing from the same model.

## 4. Stability and repeatability

| | 1.2.2 | 0.10.35 |
| --- | --- | --- |
| Same detector, same image, three runs | 0.0000 px | 0.0000 px |
| New browser, same image | 0.0000 px | 0.0000 px |
| Second sandbox instance, a day later | the same figures | the same |
| Errors in 2 × 3 runs, about 180 inferences each | none | none |
| Close and re-create | works | works |
| Memory growth over 179 inferences (process tree) | about +26 MB | about +26 MB |

**A finding that concerns both builds equally: the delegate changes the result.** The same image gives different
landmarks on the CPU and on the (software) GPU delegate:

| Pose | Largest / mean distance CPU ↔ GPU (px on a 1024 px image) |
| --- | --- |
| yaw 0 | 5.6 / 1.2 |
| yaw ±15 | 5.9 / 2.2 and 2.8 / 1.4 |
| yaw ±30 | 5.8 / 2.2 and 7.0 / 2.5 |
| yaw ±45 | 8.0 / 3.0 and 8.9 / 1.8 |
| yaw 60 / −60 | 8.0 / 2.8 and **19.1 / 7.2** |
| pitch ±20, roll ±20 | 2.7–5.4 / 1.3–1.5 |

For scale, the interocular distance in these renders is about 180 px, so the frontal difference is up to 3 %. On real
GPUs the numbers will differ again. When this was measured FaceLab tried the GPU first, so the same photograph could
be measured differently on two machines. That was decided on 2026-11-12: the CPU is the default now, see *Default
delegate* at the end.

## 5. Timing

Milliseconds; one new browser per row. Run A is 2026-11-11, run B 2026-11-12.

| Delegate | Build | Run | Cold start | First inference | Steady median | Steady p90 | Re-create |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| CPU | 1.2.2 | A1 / A2 | 361 / 353 | 519 / 536 | 74.8 / 81.7 | 84.7 / 97.1 | 257 / 227 |
| CPU | 1.2.2 | B1 / B2 | 419 / 380 | 575 / 528 | 73.3 / 76.5 | 84.1 / 84.2 | 261 / 223 |
| CPU | 0.10.35 | A1 / A2 | 340 / 359 | 548 / 535 | 70.6 / 76.1 | 77.9 / 82.5 | 188 / 196 |
| CPU | 0.10.35 | B1 / B2 | 330 / 349 | 522 / 489 | 75.4 / 72.8 | 88.1 / 84.4 | 222 / 202 |
| GPU (software) | 1.2.2 | A / B | 375 / 411 | 2785 / 2829 | 320 / 335 | 344 / 350 | 234 / 265 |
| GPU (software) | 0.10.35 | A / B | 350 / 359 | 2787 / 2886 | 325 / 325 | 348 / 359 | 242 / 225 |

- *Cold start* = importing the library, loading WASM and model, building the graph. 0.10.35 is faster by roughly
  30 ms (means 345 against 378), consistent with its smaller binary.
- *Steady inference*: means 73.7 ms against 76.6 ms; the spread between rounds of the same build is larger than the
  gap. No measurable difference.
- Neither build is faster in a way a user would notice.

## 6. Memory

Resident memory of the browser process tree, MB (page alone could not be measured, see limits).

| Delegate | Moment | 1.2.2 (4 samples) | 0.10.35 (4 samples) |
| --- | --- | --- | --- |
| any | page loaded, nothing created (6 samples) | 388–396 | 389–394 |
| CPU | after the first inference | 762–765 | 742–748 |
| CPU | after 179 inferences | 789–792 | 769–773 |
| GPU | after the first inference (2 samples) | 776–780 | 765–766 |

1.2.2 holds about 20 MB more, steadily; neither shows growth the other does not.

## 7. GPU and CPU fallback

- With WebGL available both builds create a GPU-delegate detector and run.
- With WebGL refused (every `getContext("webgl…")` returns null) both fail **at creation**, in about 0.3 s, with the
  same error (`Service "kGpuService" … emscripten_webgl_create_context() returned error 0`). FaceLab catches a failed
  creation and continues on the CPU; that path is identical for both.
- A GPU that creates a context and then fails *during inference* could not be provoked here. FaceLab's handling of it
  is covered by unit tests against a stand-in only.

## 8. Errors and limits of each build

| | 1.2.2 | 0.10.35 |
| --- | --- | --- |
| Writes `INFO: Created TensorFlow Lite XNNPACK delegate for CPU.` through `console.error` | yes | yes — FaceLab's log routing covers both |
| Console error when the reporting host cannot be reached (offline, firewall, content blocker) | one per detector instance | — |
| Needs WebAssembly SIMD | yes | no |
| Face at yaw ≥ 75° | not found | not found |
| Landmark visibility / presence for the face model | not provided | not provided |
| Future fixes | yes | no |

## 9. Network: what each build requests

Captured through the DevTools protocol; nothing was forwarded to a real third-party host.

**Assets (both builds, same origin as the page):** the JavaScript bundle and WASM loader (2 scripts), one `.wasm`,
one `.task` model, and the test images. In FaceLab these are served from the app itself (`/mediapipe/wasm`,
`/models`), with the model CDN (`storage.googleapis.com`) contacted only when the local model is missing. These are
downloads, not reports: nothing about the user or the image is in them.

**Reports (1.2.2 only):**

| When | Request | Size |
| --- | --- | --- |
| 60 s after the detector was created, then every 60 s while events are queued | `POST https://odml.pa.googleapis.com/v1/log`, `content-type: application/x-protobuf`, header `x-goog-api-key` | 38–39 bytes |
| when the detector is closed | the same endpoint | 105 bytes |

- Being cross-origin with custom headers, each report is preceded by a CORS preflight (`OPTIONS`). With the browser's
  normal security and the host unreachable, only the preflight is attempted; the logger then stops for that detector
  and the browser logs one error.
- The logger is created with every task instance, unconditionally. The typed public API has no option to disable it.
- **0.10.35: no request to any other host** — in 130 s of watching plus close, in both passes, and the string
  `odml.pa.googleapis.com` does not occur in its JavaScript.

## 10. What the report contains

Decoded from the captured bodies without a schema: field *numbers* are certain, field *meanings* are inferred from
the values and from reading the minified source, and are marked as such.

First report, about a minute in:

```
2: 1789                       constant
3: { 6: {
     1: { 1: 3, 2: "", 3: "", 4: "1.2.2", 5: "", 6: 4 }     library version; two small constants; three empty strings
     2: { 1: 16, 2: 0, 3: { 1: 11, 3: 123 } }               16 = FaceLandmarker (the source maps task names to numbers);
} }                                                         event kind 0; 123 in the range of a start-up time in ms
```

Report on close (two events of the same shape):

```
4: { 1: 11, 4: 120, 5: 381, 6: 130813, 7: 0, 8: { 1: 3, 2: 7 } }
```

In that run the benchmark had made exactly **7** inferences and kept the detector for **130.8 s**; `120` and `381`
are in the range of per-inference times in milliseconds, `0` reads as an error count. So the content is: library
version, task type, a few enum constants, counts and timings of the session.

| Sent | Evidence |
| --- | --- |
| Library version, task type (FaceLandmarker) | readable in the body |
| Number of inferences, session length, latency figures | values match what the benchmark did (inferred meaning) |
| A 39-character API key | header; shipped inside the library, the same for everyone |
| IP address, browser and OS (`User-Agent`, client hints) | inherent in any HTTP request |
| The **origin** of the page — the address FaceLab is served from, without the path | `Origin` / `Referer` headers; default referrer policy |
| When and for how long detection is used | one request a minute while a detector exists |

| Not sent | Evidence |
| --- | --- |
| The photograph, or any part of it | bodies are 38–105 bytes |
| Landmarks, blendshapes, pose | the same; 478 points alone would need several kilobytes |
| File names, analysis names or ids, the path of the page | no text field carries any; three string fields are empty |
| Cookies or a per-user identifier | the request is made without credentials (`withCredentials: false` in the source); the body has no id-like field |

Not established: the names of the fields; whether the real endpoint accepts the preflight from any origin (it could
not be reached from the sandbox); what Google derives from the reports beyond its privacy notice; whether other task
types or 1.2.3 send more. The release notes of 1.2.0 and 1.2.3 mention telemetry fields being fixed and forwarded,
so the content should be re-checked on every upgrade.

The package's own notice (README, "Privacy Notice", last modified June 5, 2026) says the same in prose — input data
stays on the device, "metrics about the performance and utilization of the APIs" are sent — and adds: *"You are
responsible for obtaining informed consent from your app users about Google's processing of MediaPipe metrics data as
required by applicable law."*

## 11. Can 0.10.35 be called telemetry-free?

One quiet test is not proof, so three independent checks:

1. **Static:** its JavaScript bundle contains no reporting endpoint, no `setInterval`, no `sendBeacon`, no
   `WebSocket`; its two `fetch` calls load the model and a graph file. The WASM loader (Emscripten's generated glue,
   the same in both builds) has `fetch` and `XMLHttpRequest` for reading the binary and files it is asked for. The
   address strings in the loader and the binary are documentation links inside error messages and protobuf type names
   (`type.googleapis.com/…`), not endpoints.
2. **Dynamic:** no third-party request in 2 × 130 s with a live detector, nor on close.
3. **In the app:** the browser suite run against FaceLab built with 0.10.35 records no request to an unknown host,
   and `third-party.e2e.ts` then asserts that no usage report is attempted for 80 s after detection.

What this cannot exclude: behaviour that only appears under conditions not exercised (other tasks, other browsers,
days of uptime). The static check is the strongest of the three: there is nothing in the code that could send.

## 12. What changed between the releases (release notes)

- 1.0.0: "Add dummy logging framework", "Add MediaPipe Tasks Privacy Notice"; interactive segmenter made legacy.
- 1.1.0: "Expose per-landmark presence scores on the Web Tasks API" (empty for the face model, see §1).
- 1.2.0: "Run face blendshapes on CPU when using the GPU delegate"; "Fix MediaPipe Tasks telemetry fields".
- 1.2.2: "Remove non-SIMD WebAssembly builds from the MediaPipe Tasks Web SDK".
- Nothing in the notes mentions a change to face-landmark accuracy, and the model file is the same.

## 13. Recommendation

**Pin `@mediapipe/tasks-vision` to exactly `0.10.35`.**

- Same landmarks, same failures, same API: nothing is given up that can be measured here.
- Smaller download, about 20 MB less memory, slightly faster start, and a fallback for browsers without SIMD.
- No report to a third party, so no consent text to write and the "no telemetry" rule holds again without an exception.

Cost, stated plainly:

- **An unmaintained line.** No future fixes. If Google ships a face model that needs a newer runtime, or a security
  fix lands only in 1.x, this has to be revisited — the benchmark is one command.
- **Unverified on real GPUs.** If 1.x turns out to be better there, that is a reason to return, with a disclosure.

What would change the recommendation: a release with a documented improvement for the face landmarker, a switch to
turn reporting off, or a measured advantage of 1.x on real photographs or real hardware.

If the owner prefers to stay on 1.x anyway, the options are a disclosure with consent (the package's notice requires
it) or blocking the request with a `connect-src` content-security policy — the latter is worth considering for any
version, because it is enforced by the browser and also covers whatever a future dependency might add. It needs a
decision about user-configured model addresses first.

Whatever is chosen, **drop the caret**: `^1.2.2` let 1.2.3 qualify on the day it was published. (Done.)

### Applied on 2026-11-12

1. `package.json`: `"@mediapipe/tasks-vision": "0.10.35"` — no caret. `npm install` refreshed the lockfile (one
   package changed; integrity `sha512-HOvadwVR…/egg==`, as published by the registry). `npm ci` then reinstalled from
   the lockfile; its `postinstall` empties `public/mediapipe/wasm` and copies the six WASM files of the pinned release
   (the two non-SIMD files are new — 1.2.2 ships four).
2. Typecheck, unit tests, production build and the browser suite pass on the otherwise unchanged source
   (48 of 48 browser tests).
3. `e2e/synthetic/third-party.e2e.ts` no longer has a branch that tolerates a usage report: it requires that no
   foreign host is contacted during import and detection, for 80 s with a detector loaded, and on leaving the page.
   `tests/dependency-pin.test.ts` fails if the range in `package.json` stops being the exact version, if the lockfile
   or the installed release disagree, or if the served WASM files are not the installed ones.
4. The exception in `PROJECT_GUIDELINES.md` §8.2 and the caveat in `README.md` are gone; §8.2 now states the pin and
   how to revisit it.

What the pin does **not** establish: that 0.10.35 is as good as 1.x on photographs or on a real GPU. Neither has been
measured (see *What was and was not measured*). The runtime line 0.10.x receives no further releases, so a security
or correctness fix would arrive only in 1.x — then repeat this benchmark before moving.

### Default delegate — decided on 2026-11-12: CPU

CPU and GPU give different landmarks for the same image (§4), and a GPU result depends on the graphics driver. The
owner decided that a measuring tool should give the same numbers on every machine:

- **The CPU is the default delegate** (`DEFAULT_DELEGATE` in `src/lib/detection.ts`, `DEFAULT_SETTINGS` in
  `src/lib/settings.ts`). With the CPU requested, no GPU instance is created at all and there is nothing to fall
  back to: a CPU failure is reported as a failure.
- **The GPU is an explicit choice** in Settings → Detection. A requested GPU is tried first and falls back to the CPU
  when it cannot be created or fails at inference, as before.
- **The delegate that produced a landmark set is recorded with it** — `LandmarkSet.detection.delegate`, and
  `requestedDelegate` when the two differ because of a fallback. The editor's Quality tab shows it
  ("… · CPU delegate · 1081 ms", or "CPU delegate (GPU was requested and failed)"). Sets written before this date
  have no such field and read "delegate not recorded"; nothing is guessed for them.
- **An existing installation is moved to the CPU.** The settings blob is written as a whole whenever any preference
  changes, so a stored `"GPU"` says nothing about a choice — it was the default. A stored delegate counts only
  together with `detection.delegateChosen`, which the Settings control writes. *Consequence:* somebody who had
  picked the GPU on purpose before this date has to pick it once more.

What this does **not** establish: how large the CPU ↔ GPU difference is on a real GPU, or how much slower the CPU is
on real hardware. Here, under software WebGL, the CPU was the faster of the two (§5); on a machine with a GPU it is
expected to be slower. `FACELAB_E2E_GPU=hardware npm run bench:mediapipe` measures both on such a machine.

Tests: `tests/detection-runtime.test.ts` (which instances are created for which request, the recorded delegate, the
fallback), `tests/settings-backup.test.ts` (the old default is not a choice; a chosen GPU survives), and in the
browser `e2e/synthetic/redetect.e2e.ts` (CPU without anything being chosen; GPU after choosing it; an old stored
`GPU` read as the default).

### One further decision this benchmark surfaced

- **Content-security policy** for `connect-src`, as defence in depth (above).

## Reproduce

The benchmark installs the releases it compares into `e2e/.cache/vendor`, so it does not depend on which release
the project itself has installed and does not change `package.json`.

```bash
npm run bench:mediapipe                                   # 1.2.2 against 0.10.35, about 12 minutes
FACELAB_BENCH_VERSIONS=1.2.3,0.10.35 npm run bench:mediapipe
FACELAB_REAL_PHOTOS=/path/to/folder npm run bench:mediapipe   # adds your photographs to the output comparison
FACELAB_E2E_GPU=hardware npm run bench:mediapipe          # on a machine with a GPU
```

Other switches (`FACELAB_BENCH_ROUNDS`, `_REPEATS`, `_SOAK`, `_WATCH_SECONDS`, `_DELEGATES`, `_SKIP`) are listed at
the top of `e2e/bench/mediapipe.bench.ts`; browser and model are found as described in `e2e/README.md`.
