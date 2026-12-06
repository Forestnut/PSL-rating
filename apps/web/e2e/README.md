# Browser harness

Six commands live here. They share one set of helpers and none of them is part of `npm test`.

| Command                | What it does                                                                                                                                                                                                                       | Input                                                                                                                                         | What a pass means                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm test:e2e`        | builds the app, starts it, drives it in Chrome                                                                                                                                                                                     | renders of one 3D head scan                                                                                                                   | the pipeline **runs**: import, detection, editing, saving, scoring, failure handling, routes                                                                                                                                                                                                                                                                                             |
| `pnpm test:photos`     | detection against hand-placed reference points                                                                                                                                                                                     | **your** photographs, outside the repository                                                                                                  | how far detected landmarks are from the reference, per landmark                                                                                                                                                                                                                                                                                                                          |
| `pnpm eval:muct`       | the same comparison over a whole public dataset, by camera, landmark, lighting, and under made-up degradations — **not to be run until the dataset's terms for this project are settled**                                          | the MUCT face database (3755 photographs, 76 hand-placed landmarks), which **you** download; never in the repository                          | nothing passes or fails on the size of an error: it reports — results in `docs/research/real-photo-evaluation.md`                                                                                                                                                                                                                                                                        |
| `pnpm eval:london`     | runs the app's detection and scoring on the London Set faces and writes their engine features next to the mean attractiveness rating of each (input of the calibration, roadmap stage 1)                                           | the London Set (102 faces, CC-BY 4.0), which **you** download from figshare into `datasets/london` (git ignores `datasets/`); never committed | nothing passes or fails: it writes `e2e/.artifacts/london/features.csv` and a first correlation in `summary.md`                                                                                                                                                                                                                                                                          |
| `pnpm bench:mediapipe` | compares builds of `@mediapipe/tasks-vision`                                                                                                                                                                                       | the same renders (plus your photographs, if given)                                                                                            | timings, memory, output agreement, network requests of each build — results in `docs/research/mediapipe-benchmark.md`                                                                                                                                                                                                                                                                    |
| `pnpm exp:visibility`  | two experiments. _Mesh visibility:_ compares a visibility test on the detector's own mesh with the occlusion the renderer knows. _Pose calibration:_ compares the head angles the app reads with the rotation the renderer applied | the same scan at 35 known rotations, and at 372                                                                                               | nothing passes or fails on the outcome. The first reports how many hidden points the test calls visible and how many visible ones it calls hidden — `docs/research/mesh-visibility-experiment.md`. The second reports the error of every pose reading per range of the turn — `docs/research/pose-calibration.md` — and fails only when it no longer reproduces its own committed record |

**A pass of the synthetic suite says nothing about accuracy on photographs.** The subject is a single scan — bald,
eyes closed — rendered at known angles. Irises, eye aperture, hair, skin tone, lighting and lenses are not exercised.
Accuracy is measured by `eval:muct` (one public dataset, which you download; `docs/research/real-photo-evaluation.md`) and
`test:photos` (your photographs) — each on its photographs and nothing beyond them.

## Running

```bash
pnpm test:e2e          # vite build, then the synthetic suite (about 13 minutes; 202 tests)
pnpm test:e2e:run      # the suite against the existing build in dist/
FACELAB_BASE_URL=http://localhost:3000 pnpm test:e2e:run   # against an app that is already running
pnpm exp:visibility    # both experiments (about 4½ minutes); does not need the app
pnpm exp:visibility -- e2e/visibility/mesh-visibility.exp.ts    # the mesh-visibility experiment alone (about 3½ minutes)
pnpm exp:visibility -- e2e/visibility/pose-calibration.exp.ts   # the pose calibration alone (about 2 minutes the first time, 1 afterwards)
FACELAB_MUCT_DIR=/folder pnpm eval:muct   # detection against the MUCT photographs (about 15 minutes); does not need the app
pnpm eval:london   # London Set faces → features.csv (a few minutes); folder `datasets/london` or FACELAB_LONDON_DIR in `.env.local` (see `.env.example`)
```

The AI routes are not part of this suite, so `apps/api` does not need to run.

### What it needs

| Need                        | How it is found                                                         | Override                                                                                        |
| --------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Chrome, Chromium or Edge    | installed browser in the usual place                                    | `FACELAB_CHROME=/path/to/chrome`                                                                |
| …on Linux without a browser | not installed automatically                                             | `FACELAB_E2E_INSTALL_CHROMIUM=1` installs `@sparticuz/chromium` into `e2e/.cache` (about 70 MB) |
| `face_landmarker.task`      | `public/models/`, then `e2e/.cache/models/`, then the official download | `FACELAB_MODEL_PATH=/path/to/face_landmarker.task`                                              |
| head scan + three.js        | downloaded into `e2e/.cache` on first use                               | `FACELAB_E2E_ASSETS=/folder/with/LeePerrySmith.glb+Map-COL.jpg`                                 |

Every downloaded file is checked against a SHA-256 pinned in `support/env.ts`; a file with other content is refused.
`e2e/.cache` and `e2e/.artifacts` are ignored by git and can be deleted at any time.

Other switches: `FACELAB_E2E_GPU=hardware` (use the real GPU instead of software rendering),
`FACELAB_E2E_HEADFUL=1` (show the browser), `FACELAB_E2E_PORT`, `FACELAB_E2E_CACHE`, `FACELAB_E2E_ARTIFACTS`.

The mesh-visibility experiment has its own switches: `FACELAB_VIS_DELEGATE` (`CPU`, the default, or `GPU`),
`FACELAB_VIS_YAW_MAX` (70), `FACELAB_VIS_YAW_STEP` (5) and `FACELAB_VIS_RADIUS_PERCENT` (2 — how far around a point
it is traced a second time, in percent of the interpupillary distance). It writes `report.md`, `results.json` and
fourteen pictures to `e2e/.artifacts/mesh-visibility/<delegate>/`.

The pose calibration reads `FACELAB_VIS_DELEGATE` too, and `FACELAB_POSE_RECORD=write`, which replaces its committed
record (`visibility/pose-calibration.record.json`) and the tables `docs/research/pose-calibration.md` quotes from it — on
purpose only, and the diff is to be read. Its poses are fixed by the protocol in that document and have no switch.
It writes `report.md` and `results.json`, no picture, to `e2e/.artifacts/pose-calibration/<delegate>/`.

Behind a proxy that re-signs TLS, Node's `fetch` rejects the certificate; the downloader then falls back to `curl`,
which uses the system's certificates. In a sandbox that cannot reach `storage.googleapis.com`, obtain the model from
anywhere, check its SHA-256 against `support/env.ts`, and pass it with `FACELAB_MODEL_PATH`.

## The synthetic subject

"Infinite, 3D Head Scan" by Lee Perry-Smith, CC BY 3.0 Unported (www.triplegangers.com, www.ir-ltd.net), as shipped
with the three.js examples. It is a scan of a real person, so it is **fetched on demand and never committed** — and
neither are its renders. `support/render/render.html` turns it by a known angle; `support/env.ts` lists the poses.

The renderer also answers two questions about the scan itself, without drawing anything: which spot of the surface a
pixel shows (`scanPointsAt`), and where that spot lies in another pose and whether the camera sees it there
(`scanVisibilityAt`). The visibility experiment takes its ground truth from these two. A third, `sceneRotations`,
returns the rotation of the head, of the scan and of the camera in the scene for a pose; the pose calibration checks
with it that the rotation its arithmetic assumes is the one that was drawn. The pictures are what they were before
the functions were added: the standard renders are byte-identical — compared by SHA-256 when the first two were
added (all five) and when the third was (those at 0°, 25°, 40° and 60°).

## Layout

```
e2e/
  vitest.config.ts          synthetic suite          global-setup.ts   browser, fixtures, app server
  vitest.real.config.ts     photographs              vitest.bench.config.ts   benchmark
  vitest.visibility.config.ts   the two experiments of visibility/
  vitest.datasets.config.ts     detection against a dataset of hand-annotated photographs
  support/
    env.ts                  paths, pinned fixtures, switches
    browser.ts              finds and launches a browser
    server.ts               starts `vite preview` on a free port (or uses FACELAB_BASE_URL)
    fixtures.ts             model, head scan, renderer, renders — cached and checksum-verified
    network.ts              serves the model (or withholds it: `model`, `holdModel()`), keeps third-party requests
                            inside the machine, records them
    app.ts                  page helpers: stage images, create, detect, drag, tools, place, add, remove, undo,
                            delegate, save state, two tabs (conflict notice, stored record, held notices), scoring
                            (`missingInputs`, `scoringSummary`, `historyCoverage`, `pageWidth`,
                            `storeSnapshotsAsOlderEngine`); phones (`asPhone`, `pageFit`, `reach`, `fingers`,
                            `cutPlaceholders`, stored copies of an analysis and of chats — see "Phones" below)
    context.ts              one browser per spec file; evidence (screenshot + console) on failure
    landmark-error.ts       comparison with reference landmarks (unit-tested in tests/landmark-error.test.ts)
    mesh-visibility.ts      which mesh vertices face the camera unobstructed — pure functions, no browser
                            (unit-tested in tests/mesh-visibility.test.ts)
    pose-calibration.ts     the arithmetic of the pose calibration: the rotation the harness applies, the truths,
                            the measures, the fitted table, the report's tables — pure functions, no browser
                            (unit-tested in tests/pose-calibration.test.ts)
    detector/detect.html    runs the project's build of MediaPipe on one picture with the app's options and returns
                            the raw mesh; can alter the picture first (mirror, scale, blur, exposure, rotate, cover,
                            JPEG) and draw points over it. Used by visibility/ and datasets/
  synthetic/                import-detect, editor, redetect, removal, autosave, two-tabs, scoring, detection-failure,
                            routes, third-party, responsive (every view at five phone widths, by finger, and at
                            four wider ones — about half of the suite's tests and of its time)
  real/                     photographs.e2e.ts, README.md, manifest.example.json
  bench/                    mediapipe.bench.ts, page.html, protobuf.ts
  visibility/               mesh-visibility.exp.ts; pose-calibration.exp.ts and its record,
                            pose-calibration.record.json (numbers only: per picture the pose, face or no face,
                            the matrix and the readings)
  datasets/                 muct.ts (file format, which MUCT point is which FaceLab landmark), evaluation.ts (the
                            arithmetic; unit-tested in tests/dataset-evaluation.test.ts), muct.exp.ts (the run and
                            the report). The dataset itself is never here: FACELAB_MUCT_DIR names where you put it
```

### A dataset of faces is never in the repository

`pnpm eval:muct` reads the MUCT photographs and landmarks from the directory in `FACELAB_MUCT_DIR` and writes its
report and its raw results — two text files — to `e2e/.artifacts/dataset-eval/`, which git ignores. It draws no
picture of a photograph (it used to, for eight people the dataset lets academic papers show; removed, and
`tests/dataset-evaluation.test.ts` holds it to that). No photograph, coordinate or per-photograph figure goes into a
commit, a fixture or a document — the dataset's terms forbid reproducing the images, and the people in them did not
agree to more. Only aggregate figures are written down (`docs/research/real-photo-evaluation.md`). Without the variable the
run reports itself as skipped.

**Do not run it for now.** MUCT is "freely available for academic use"; whether this project's use is covered is
unresolved (`docs/research/real-photo-evaluation.md` §1). The run is kept so the published figures can be traced, not to be
repeated or extended.

### Every screen: `views.e2e.ts`

The short, current check (about three minutes): every screen of the app at 320, 360, 375, 390 and 430 px is as wide
as the screen, controls a finger presses are 40 px high, and on a desktop every screen has one `h1`, a `main`, a
title, a language, and a name or label on every button, link and field. Run it after a UI change:
`pnpm --filter @facelab/web build && pnpm test:e2e:run -- e2e/synthetic/views.e2e.ts`. (The e2e run serves `dist/`, so
build first.)

### Phones (older, long suite)

> `responsive.e2e.ts` was written for the UI before the rebuild (old menus, pages that no longer exist) and its
> set-up fails in a container. Treat it as a source of ideas until it is brought up to date; `views.e2e.ts` is the
> current check.

`responsive.e2e.ts` opens every view of the app — seventeen — at 320, 360, 375, 390 and 430 px, as a phone:
`asPhone(page, width)` sets the viewport with `isMobile` and `hasTouch`, so the browser lays the page out the way a
phone does (a page wider than the screen is **zoomed out** to fit, which `scrollWidth` alone would not show) and
`(pointer: coarse)` matches. The height is that of a phone of that width (`PHONE_HEIGHTS`): the narrowest are also
the shortest.

What is asserted is not only the width:

| Helper                  | Asks                                                                                                                                                                                           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pageFit(page)`         | is the page as wide as the screen, at zoom 1; does anything reach past the edge without being clipped or scrolled; which controls are under 40 px high                                         |
| `reach(page, selector)` | can each of these be hit: has a size, is on the screen, is drawn (`opacity`), its text is not cut, and the element at its centre is itself — nothing lies over it                              |
| `cutPlaceholders(page)` | does the placeholder of every empty field fit the field                                                                                                                                        |
| `fingers(page)`         | `tap`, `drag` (with `cancel`), `pinch` — touch events through the debugger, so the page gets `pointerdown` with `pointerType: "touch"`, `touchend`, and the click the browser adds after a tap |

Each view also has a `purpose`: what it is for, checked by what is on the screen — the report's reference column, a
block per metric with all six parts, the editor's canvas as wide as the screen with its controls under it. A view
that fits because something was hidden fails there.

Three things learnt the hard way, kept here so they are not learnt again: a toast lies over the lower edge for
five seconds and covers what is under it (`dismissNotifications`); the canvas's position goes stale after any scroll
(`canvasInView` before every gesture); and one analysis used at every width keeps what a failed test left behind
(`keepStoredCopy` after set-up, `restoreStoredCopy` before each width).

`pnpm test:e2e:run -- e2e/synthetic/responsive.e2e.ts -t "375 px wide"` runs one width (about two minutes).

### Ending a page without telling it

`autosave.e2e.ts` crashes the renderer process of a tab (`Page.crash` over the DevTools protocol) right after an
edit. Unlike `page.close()` this delivers no `visibilitychange`, `pagehide` or `beforeunload` — it is what a killed
or discarded tab looks like. What is left behind is read by a page of the same origin that does not run the app (a
static file), so nothing can act on it while it is being inspected. The test first asserts that the store does _not_
have the edit — otherwise the crash came too late and the test would prove nothing.

## How the specs find things

Through attributes the app publishes for this purpose, not through class names or positions:

| Attribute                                          | Where                                                                                    | Carries                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data-testid="landmark-editor"`                    | editor root                                                                              | `data-view`, `data-tool` (`select`, `add`, `delete`, …), `data-detection` (`idle`, `running`, `ok`, `no-face`, `unavailable`, `failed`), `data-detection-runs`, `data-detection-delegate` (delegate recorded with the set on screen; empty when none), `data-can-undo`, `data-can-redo`                                                                                                                       |
| `data-testid="image-overlay"`                      | SVG over the photograph                                                                  | its `viewBox` is the stored image in pixels; `data-interactive` where it takes pointer input (the editor)                                                                                                                                                                                                                                                                                                     |
| `data-point-id`                                    | each landmark marker                                                                     | `data-x`, `data-y` in image pixels, `data-source` (`detected`, `adjusted`, `manual`, `custom`, `template`), `data-confidence`                                                                                                                                                                                                                                                                                 |
| `data-testid="selected-landmark"`                  | landmark card                                                                            | `data-landmark-id`, `data-source`, `data-confidence`                                                                                                                                                                                                                                                                                                                                                          |
| `data-testid="core-completeness"`                  | landmark panel                                                                           | `data-placed`, `data-total`                                                                                                                                                                                                                                                                                                                                                                                   |
| `data-testid="guided-placement"`                   | banner while "Place missing" or "Place by hand" runs                                     | `data-landmark-id` (the one asked for), `data-remaining`                                                                                                                                                                                                                                                                                                                                                      |
| `data-testid="landmark-row"`                       | each row of the landmark list                                                            | `data-landmark-id`, `data-state` (`placed`; `removed`: a person removed it and Detect leaves it out; `absent`: nobody placed it)                                                                                                                                                                                                                                                                              |
| `data-testid="removed-landmark"`                   | card of a selected landmark that is removed                                              | `data-landmark-id`, `data-source` (of the point as it was removed). Inside: `restore-landmark` ("Put back"), `place-landmark` ("Place by hand"), `allow-detection`                                                                                                                                                                                                                                            |
| `data-testid="detection-info"`                     | editor, Quality tab                                                                      | `data-delegate`, `data-requested-delegate`; the text a person reads                                                                                                                                                                                                                                                                                                                                           |
| `data-testid="detection-delegate"`                 | Settings → Detection                                                                     | the `<select>`; its value is the delegate in use                                                                                                                                                                                                                                                                                                                                                              |
| `data-testid="save-status"`                        | top bar                                                                                  | `data-state` (`idle`, `saving`, `saved`, `error`, `conflict`), `data-analysis-id` (the open analysis)                                                                                                                                                                                                                                                                                                         |
| `data-testid="save-conflicts"`                     | notice under the top bar                                                                 | present only while a change of this tab is not stored because another tab changed or deleted the analysis                                                                                                                                                                                                                                                                                                     |
| `data-testid="save-conflict"`                      | one row of that notice                                                                   | `data-analysis-id`, `data-kind` (`changed`, `deleted`), `data-source` (`write`: storage refused the save; `storage`: found by comparing with storage; `recovery`: a journaled change at start-up). Inside: `save-conflict-headline`, `save-conflict-detail`, buttons `data-choice` (`keep-both`, `take-theirs`, `keep-mine`) and, while a choice waits for its confirmation, `data-confirm` and `data-cancel` |
| `data-testid="analysis-unavailable"`               | any analysis route                                                                       | shown instead of the analysis when it cannot be opened; its text says why                                                                                                                                                                                                                                                                                                                                     |
| `data-analysis-id`                                 | each entry of the analysis switcher                                                      | the analysis it opens                                                                                                                                                                                                                                                                                                                                                                                         |
| `data-testid="staged-image"`                       | import page                                                                              | `data-file`, `data-role`                                                                                                                                                                                                                                                                                                                                                                                      |
| `data-testid="missing-inputs"`                     | Scoring page                                                                             | `data-count`; rows carry `data-input="kind:id"` and `data-state` (`no-view`, `missing-landmark`, `unrated`); inside a row, `data-reason` is the sentence that says what is missing                                                                                                                                                                                                                            |
| `data-testid="missing-actions"`                    | Scoring page, above that list                                                            | one item per kind of gap: `data-gap` (the state), `data-count`, `data-action` (the sentence: "Add a side photograph: 30 inputs need one.")                                                                                                                                                                                                                                                                    |
| `data-testid="partial-model"`                      | Scoring page                                                                             | present only when the score rests on less than 80 % of the model; `data-coverage`. Inside: `coverage-actions`                                                                                                                                                                                                                                                                                                 |
| `data-testid="model-coverage"`, `"photo-coverage"` | Scoring page                                                                             | `data-value`, the figure with four decimals                                                                                                                                                                                                                                                                                                                                                                   |
| `data-testid="score-coverage"`                     | under a score dial that shows coverage                                                   | `data-partial` (`true`, `false`)                                                                                                                                                                                                                                                                                                                                                                              |
| `data-testid="coverage-note"`                      | overview, printed report                                                                 | the sentence "Partial model: 55% of it was evaluated — …"; absent when the score is not partial                                                                                                                                                                                                                                                                                                               |
| `data-testid="coverage-actions"`                   | overview; inside `partial-model`                                                         | the list of what would complete the model                                                                                                                                                                                                                                                                                                                                                                     |
| `data-testid="side-view-waiting"`                  | overview, notice shown without a side photograph                                         | `data-count`: metrics that wait for it                                                                                                                                                                                                                                                                                                                                                                        |
| `data-pillar`                                      | each pillar row of the Scoring page                                                      | `data-present`, `data-asked` (inputs with a score / inputs the profile asks for), `data-coverage`                                                                                                                                                                                                                                                                                                             |
| `data-testid="not-scored"`                         | Scoring page                                                                             | present only with custom metrics; `data-count`; rows carry `data-not-scored="<metric id>"`                                                                                                                                                                                                                                                                                                                    |
| `data-input-state`                                 | the label inside a state badge                                                           | the state it names                                                                                                                                                                                                                                                                                                                                                                                            |
| `data-source-view`                                 | metric table row, where a value was measured on another photograph than the metric's own | that photograph (`threeQuarter`); the metric detail has `data-testid="metric-source-view"`                                                                                                                                                                                                                                                                                                                    |
| `data-testid="metric-missing-landmarks"`           | metric detail                                                                            | the landmarks a metric without a value still needs                                                                                                                                                                                                                                                                                                                                                            |
| `data-coverage-count`                              | every snapshot row on the History page and in the Scoring page's snapshot list           | `model` (counted as engine 0.5.2 counts) or `legacy`; on the History page also `data-analysis`                                                                                                                                                                                                                                                                                                                |
| `data-testid="coverage-versions-note"`             | History page                                                                             | present only when both kinds of coverage figure are listed                                                                                                                                                                                                                                                                                                                                                    |

Controls are clicked by the name a person reads ("Detect", "Create analysis"). Renaming one breaks a spec, on purpose.

## Rules for new specs

- No retries. A browser test that fails one time in ten is reporting something; find out what.
- Wait for a state the app publishes, not for a number of milliseconds.
- One browser per file, nothing shared between files; each spec creates the analysis it needs.
- Third-party hosts are never contacted: `network.ts` fails or answers those requests locally and records them.
  `third-party.e2e.ts` fails on any foreign host — during import and detection, for 80 s with a detector loaded (the
  usage logger of `@mediapipe/tasks-vision` 1.x reports after about a minute) and on leaving the page. The project is
  pinned to 0.10.35, which has no such logger; the spec has no branch that tolerates a report.
- Inference blocks the page, so "do something while a run is in flight" cannot be done by clicking quickly. Two tools
  exist for it: `clickAtOnce` presses several controls in one task, and `network.holdModel()` keeps a detector that has
  not loaded its model yet waiting until the test lets go (`redetect.e2e.ts` uses both).
- A new guard gets a mutation check once: remove the guard, see the spec fail, put it back. A spec that passes either
  way is not testing the guard.
- Two tabs: which tab saves first is a race, and a test must not depend on who wins. Either let it run and assert what
  holds for every outcome (`two-tabs.e2e.ts`, "both tabs edit at almost the same moment"), or arrange the order:
  `controlTabNotices` + `holdTabNotices` make one tab hear late, `withoutTabNotices` removes `BroadcastChannel`
  altogether. Read what is stored with `storedAnalysis` — straight from IndexedDB, not through the app, whose copy in
  memory is the thing under test.
- Read a value from the attribute that carries it, never from the text or the position of an element: a helper that
  took "the last `span` of the row" returned the badge label instead of the sentence, and passed for the wrong reason
  on another page.
- Stored data of an older version cannot be produced by the app. `storeSnapshotsAsOlderEngine` rewrites the stored
  snapshots of one analysis into the shape engine 0.5.1 wrote; it is a stand-in, and the shape it writes is the test's
  claim about that version, not a recording of it.
- When a test fails, `e2e/.artifacts/failures/` holds the screenshot, the console and the request list.
- Say in the test what the input was. "Detects a three-quarter view" on a render is a statement about a render.

## Known limits

- Chromium only. Firefox and Safari have their own IndexedDB and page-lifecycle behaviour and are not covered.
- The browser used here reports every tab as visible all the time. Two tabs therefore behave like two windows side by
  side; what the app does when a tab is hidden or shown again (store at once, compare with storage) is covered by the
  unit suite (`tests/two-tabs.test.ts`, `tests/autosave.test.ts`), not here.
- Software WebGL by default; a real GPU failure and real-hardware timings need `FACELAB_E2E_GPU=hardware` on a
  machine that has one.
- The model CDN fallback is simulated (refused or served locally), never actually reached.
- AI routes are not exercised here: they live in `apps/api` and are tested there (`pnpm --filter @facelab/api test`).
- Detection times seen here are not the app's: the page is drawn by a software rasteriser on a small machine. A run
  takes 1–7 s, and noticeably longer right after pointer activity — once 18 s, in `redetect.e2e.ts`, every time. The
  cause was not investigated beyond that; only the outcome of a run is asserted, never its duration.
- A click that lands on an existing marker selects that marker also while the add tool or guided placement is active,
  so a landmark cannot be placed exactly on top of another one's marker. The specs place points clear of markers.
- The scoring specs assert what the pages say about a score — states, counts, coverage, the partial label — and that
  the two coverage figures agree with each other. They do not assert any score value: the subject is a render, and
  the number it gets (7.38 from the frontal render) means nothing. That no score moved between engine versions is the
  unit suite's claim (`tests/score-golden.test.ts`), on synthetic geometry.
- Phones are emulated, not held: Chromium with a phone's viewport and touch events sent through the debugger. No
  real device, no Safari, no on-screen keyboard, no landscape, no browser bars that come and go, no pinch by two real
  fingers. The widths are 320, 360, 375, 390 and 430 px, each with the height of a phone that wide; wider screens are
  only checked for fitting (600, 768, 1024, 1280 px). What a control _feels_ like under a thumb is not measured — only
  that it is 40 px high, on the screen, drawn, and not covered. What a person with a phone would have to try, step by
  step, with what this suite does and does not say about each step: `docs/phone-test-checklist.md` (not run).
- `exp:visibility` measures one scan. Its figures are rates on that scan, not thresholds, and nothing in the app
  reads them. The ground truth of the mesh experiment starts from where the detector puts a point in the frontal
  render; a point the detector misplaces there is followed from the wrong spot.
- The pose calibration is the same one scan: 372 pictures along three curves, not 372 faces. It knows the rotation
  it applied, so yaw and roll have a truth; for pitch only the change from the frontal picture has one. It says how
  far a pose reading is from the turn. It does not say whether a landmark is visible, and no limit of the app was
  moved because of it. Only the CPU delegate is held to the record; the GPU figures were measured once, on software
  WebGL.
