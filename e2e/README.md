# Browser harness

Three things live here. They share one set of helpers and none of them is part of `npm test`.

| Command | What it does | Input | What a pass means |
| --- | --- | --- | --- |
| `npm run test:e2e` | builds the app, starts it, drives it in Chrome | renders of one 3D head scan | the pipeline **runs**: import, detection, editing, saving, scoring, failure handling, routes |
| `npm run test:photos` | detection against hand-placed reference points | **your** photographs, outside the repository | how far detected landmarks are from the reference, per landmark |
| `npm run bench:mediapipe` | compares builds of `@mediapipe/tasks-vision` | the same renders (plus your photographs, if given) | timings, memory, output agreement, network requests of each build — results in `docs/mediapipe-benchmark.md` |

**A pass of the synthetic suite says nothing about accuracy on photographs.** The subject is a single scan — bald,
eyes closed — rendered at known angles. Irises, eye aperture, hair, skin tone, lighting and lenses are not exercised.
Only `test:photos` measures accuracy, and only on the photographs you give it.

## Running

```bash
npm run test:e2e          # next build, then the synthetic suite (about 4 minutes; 48 tests)
npm run test:e2e:run      # the suite against the existing build in .next
FACELAB_BASE_URL=http://localhost:3000 npm run test:e2e:run   # against an app that is already running
```

Stop `next dev` before `npm run test:e2e`: the build and the dev server share `.next`.

### What it needs

| Need | How it is found | Override |
| --- | --- | --- |
| Chrome, Chromium or Edge | installed browser in the usual place | `FACELAB_CHROME=/path/to/chrome` |
| …on Linux without a browser | not installed automatically | `FACELAB_E2E_INSTALL_CHROMIUM=1` installs `@sparticuz/chromium` into `e2e/.cache` (about 70 MB) |
| `face_landmarker.task` | `public/models/`, then `e2e/.cache/models/`, then the official download | `FACELAB_MODEL_PATH=/path/to/face_landmarker.task` |
| head scan + three.js | downloaded into `e2e/.cache` on first use | `FACELAB_E2E_ASSETS=/folder/with/LeePerrySmith.glb+Map-COL.jpg` |

Every downloaded file is checked against a SHA-256 pinned in `support/env.ts`; a file with other content is refused.
`e2e/.cache` and `e2e/.artifacts` are ignored by git and can be deleted at any time.

Other switches: `FACELAB_E2E_GPU=hardware` (use the real GPU instead of software rendering),
`FACELAB_E2E_HEADFUL=1` (show the browser), `FACELAB_E2E_PORT`, `FACELAB_E2E_CACHE`, `FACELAB_E2E_ARTIFACTS`.

Behind a proxy that re-signs TLS, Node's `fetch` rejects the certificate; the downloader then falls back to `curl`,
which uses the system's certificates. In a sandbox that cannot reach `storage.googleapis.com`, obtain the model from
anywhere, check its SHA-256 against `support/env.ts`, and pass it with `FACELAB_MODEL_PATH`.

## The synthetic subject

"Infinite, 3D Head Scan" by Lee Perry-Smith, CC BY 3.0 Unported (www.triplegangers.com, www.ir-ltd.net), as shipped
with the three.js examples. It is a scan of a real person, so it is **fetched on demand and never committed** — and
neither are its renders. `support/render/render.html` turns it by a known angle; `support/env.ts` lists the poses.

## Layout

```
e2e/
  vitest.config.ts          synthetic suite          global-setup.ts   browser, fixtures, app server
  vitest.real.config.ts     photographs              vitest.bench.config.ts   benchmark
  support/
    env.ts                  paths, pinned fixtures, switches
    browser.ts              finds and launches a browser
    server.ts               starts `next start` on a free port (or uses FACELAB_BASE_URL)
    fixtures.ts             model, head scan, renderer, renders — cached and checksum-verified
    network.ts              serves the model, keeps third-party requests inside the machine, records them
    app.ts                  page helpers: stage images, create, detect, drag, undo, save state, scoring
    context.ts              one browser per spec file; evidence (screenshot + console) on failure
    landmark-error.ts       comparison with reference landmarks (unit-tested in tests/landmark-error.test.ts)
  synthetic/                import-detect, editor, autosave, scoring, detection-failure, routes, third-party
  real/                     photographs.e2e.ts, README.md, manifest.example.json
  bench/                    mediapipe.bench.ts, page.html, protobuf.ts
```

## How the specs find things

Through attributes the app publishes for this purpose, not through class names or positions:

| Attribute | Where | Carries |
| --- | --- | --- |
| `data-testid="landmark-editor"` | editor root | `data-view`, `data-detection` (`idle`, `running`, `ok`, `no-face`, `unavailable`, `failed`), `data-detection-runs` |
| `data-testid="image-overlay"` | SVG over the photograph | its `viewBox` is the stored image in pixels |
| `data-point-id` | each landmark marker | `data-x`, `data-y` in image pixels |
| `data-testid="selected-landmark"` | landmark card | `data-landmark-id`, `data-source`, `data-confidence` |
| `data-testid="core-completeness"` | landmark panel | `data-placed`, `data-total` |
| `data-testid="save-status"` | top bar | `data-state` (`idle`, `saving`, `saved`, `error`) |
| `data-testid="staged-image"` | import page | `data-file`, `data-role` |
| `data-testid="missing-inputs"` | Scoring page | `data-count`; rows carry `data-input="kind:id"` |

Controls are clicked by the name a person reads ("Detect", "Create analysis"). Renaming one breaks a spec, on purpose.

## Rules for new specs

- No retries. A browser test that fails one time in ten is reporting something; find out what.
- Wait for a state the app publishes, not for a number of milliseconds.
- One browser per file, nothing shared between files; each spec creates the analysis it needs.
- Third-party hosts are never contacted: `network.ts` fails or answers those requests locally and records them.
  `third-party.e2e.ts` fails on any foreign host — during import and detection, for 80 s with a detector loaded (the
  usage logger of `@mediapipe/tasks-vision` 1.x reports after about a minute) and on leaving the page. The project is
  pinned to 0.10.35, which has no such logger; the spec has no branch that tolerates a report.
- When a test fails, `e2e/.artifacts/failures/` holds the screenshot, the console and the request list.
- Say in the test what the input was. "Detects a three-quarter view" on a render is a statement about a render.

## Known limits

- Chromium only. Firefox and Safari have their own IndexedDB and page-lifecycle behaviour and are not covered.
- Software WebGL by default; a real GPU failure and real-hardware timings need `FACELAB_E2E_GPU=hardware` on a
  machine that has one.
- The model CDN fallback is simulated (refused or served locally), never actually reached.
- AI routes are only checked for an answer (`/api/ai/providers`); no provider is called.
