# FaceLab — project state

Handover document. A new session should be able to continue from this file plus the repository alone.
Last updated: 2026-11-12 (second pass: durable autosave, browser harness in the repository, MediaPipe benchmark, two design proposals).

| Question | Read |
|---|---|
| What is this product, and what must not break architecturally? | §1, §2 |
| What works today, module by module? | §3 |
| Why does it work that way? | §4 |
| Where did the last iteration stop? | §5, §6 |
| What is broken or unverified? | §7 |
| What should I do next? | §8, §9 |
| How do I run and verify it? | §10 |

Rules that must survive any change: [`PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md).
Module-level critique and improvement ideas: [`docs/audit.md`](./audit.md).
Phased plan: [`docs/roadmap.md`](./roadmap.md). History of what was verified: [`docs/development-log.md`](./development-log.md).
Waiting for the owner: [`docs/mediapipe-benchmark.md`](./mediapipe-benchmark.md) (which MediaPipe release),
[`docs/design/landmark-visibility.md`](./design/landmark-visibility.md) and
[`docs/design/scoring-semantics.md`](./design/scoring-semantics.md) (proposals, nothing built).

---

## 1. What FaceLab is

A local-first facial anthropometry workbench: import photographs, place or detect 51 landmarks, compute 91 metrics
deterministically, score them against evidence-tagged reference models, explain every number, and track change over
time. Landmarks are the source of truth; manual placement is first-class and works without any AI or model download.

**Current stage:** private tool for the author and a few friends — single owner, no accounts, no server-side data,
no subscriptions. Analyses can be created, edited, scored, compared, exported and imported.

**Long-term ambition (architecture only, not scope):** professional/commercial platform — accounts, workspaces,
cloud database and image storage, controlled sharing, client workflows, subscriptions, admin tooling, 3D scanning and
morphology, stronger CV. None of that is built. What *is* built is the boundary that would let it be added without
rewriting the engine.

**Explicitly out of scope for now:** auth, payments, cloud storage, community, education portal, 3D scanning,
admin panel, single-analysis share files. Do not start them because a doc mentions them.

## 2. Architecture

Dependency direction (no cycles): `domain → lib → store → hooks → components → app`.

```
src/domain      pure: geometry (+ viewport maths), landmarks & resolver, 91 metrics, overlay primitives,
                scoring engine & profiles, features, expression DSL, analysis compute/measurements/guides/quality
src/lib         persistence/ (contracts, IndexedDB adapter, migrations, portable export, unsaved-change journal),
                autosave (save queue, page-hide hook), image decode/encode, detection (MediaPipe), settings,
                export (JSON/CSV/Markdown), clipboard, object-URL cache
src/store       zustand: analysis (single write path through the save queue, undo/redo), settings, ui
src/ai          provider catalogue + browser transport for /api/ai (no prompts, no secrets)
src/server      credential vault, provider transport, prompts, HTTP helpers (server-only)
src/hooks       useAnalysisData (memoised computation), useAI
src/components  ui primitives, layout shell, analysis panels, editor (canvas, panels), metric & feature views
src/app         App Router pages + /api/ai handlers (composition only)
tests           vitest, node environment; fake-indexeddb for persistence
e2e             browser harness (vitest + puppeteer-core): synthetic suite, real-photograph validation, MediaPipe
                benchmark — never part of `npm test`; see `e2e/README.md`
```

**Persistence boundary (new this iteration).** `src/lib/persistence` is the only module that knows `indexedDB`.

- `types.ts` — repository contracts (`AnalysisRepository`, `ImageRepository`, `SettingsRepository`, `DataRepository`,
  …), record types, `PortableExport`, `DATABASE_SCHEMA_VERSION` (2), `PORTABLE_VERSION` (2).
- `indexeddb.ts` — the adapter, the upgrade path, the `meta` store, `repositories` singleton, named bindings.
- `migrations.ts` — pure, idempotent migrations shared by the database upgrade and the portable import.
- `index.ts` — facade re-exporting the old helper names (`saveAnalysis`, `putImage`, …) so call sites stay readable.

**Record identity and ownership.** `Analysis` carries `schemaVersion`, `ownerId` (default `"local"`), `visibility`
(`private | shared`) and optional `importedFrom`. Settings records carry `scope` (`app | user`), `ownerId` and
`updatedAt`. Images inherit ownership from the analysis that references them; there is no separate blob namespace yet.

**Portable data.** Export = one JSON document (`format: "facelab.backup"`, version 2) with manifest, analyses,
profiles, chats, prompts, scoped settings and base64 images. Import accepts v1 and v2, migrates per record, and returns
a summary (counts, skipped records with reasons, foreign owners).

**Detection.** `src/lib/detection.ts`: canvas input ≤1024 px, serialised calls, GPU→CPU retry at inference, model URL
probing (`available | missing | blocked | unknown`), load timeout, typed `DetectionError`
(`invalid-input | unsupported-environment | wasm-load | model-load | inference | no-face`), copyable diagnostics and a
`runDetectionSelfTest()` that runs the real pipeline on a generated image. Model URLs are tried in order (the CDN
only when the local model is missing or fails to load). The runtime's stderr is routed by its own severity prefix
(`src/lib/detectionLog.ts`) and kept for the report. A GPU delegate that failed while the CPU answered is not retried
until the detector is reset. **Open:** the mapping has no notion of a point hidden by the head's rotation, and the
runtime sends usage metrics to Google (§7).

## 3. Module status

| Module | Status | Notes |
|---|---|---|
| Persistence | Solid | schema v2, ownership, portable v2, explicit import-conflict policy, blob-ownership guard, tested against a real v1 database; durable autosave (one save queue, write on page hide, unsaved-change journal); two tabs on one analysis are detected — a write is conditional on the stored version, a refused change is kept and a person chooses |
| Browser harness | New | `npm run test:e2e` (48 tests, synthetic renders), `npm run test:photos` (reference landmarks on your photographs; none supplied yet), `npm run bench:mediapipe`; Chromium only, no CI |
| Geometry core | Solid | deterministic, pure, 91 metrics; pixel units only (no absolute calibration) |
| Landmark editor | Solid | guides, annotated measurements, metric focus, bounded zoom/pan, 4× loupe, snapping with indicator, centre-on-point (`F`), touch-safe surface, annotation toggle |
| Measurement tools | Solid | 8 kinds incl. ratio/parallel/perpendicular/symmetry; one chip per measurement |
| Detection (MediaPipe) | Runs end to end; unreliable off-frontal | observed in headless Chromium with the real model on rendered images: frontal works; from 10° of yaw hidden far-side points are still written as `detected`; a true profile is not detected; accuracy on real photographs unmeasured |
| Scoring / PSL | Solid, open semantics | profiles, reliability, coverage, overrides, explanation trail, snapshots; missing inputs listed once with the places that use them (engine 0.5.1); what coverage counts is an open question (§7) |
| Harmony / Angularity / Dimorphism | Basic–Solid | metric explorers; limited spatial explanation |
| Features | Partial | manual + AI ratings with provenance; no crops/anchors |
| AI integration | Solid technically, unverified live | server-side keys, 6 providers, consent gate, strict JSON |
| FaceGPT | Basic–Solid | grounded context; no streaming, no citations |
| Compare / History | Basic–Solid | delta tables, snapshot timeline; no visual diff |
| Library / Profiles / Settings | Solid | formulas, prompt library, provider config, data round-trip |
| Editor UX | Improving | toolbar decluttered (measurement tools moved to their panel), diagnostics behind a disclosure |

## 4. Key decisions

- **Measurement engine is pixel-space and scale-free.** Absolute units need camera calibration (roadmap).
- **Front views use an estimated facial axis; profiles use the Frankfurt horizontal.** Frames are never mixed.
- **Overlay primitives are the only drawing vocabulary.** `domain/metrics/overlay.ts` → `ImageWithOverlay`; pages never
  hand-draw SVG geometry. Landmark marker/label sizes are compensated for both fit scale *and* editor zoom.
- **Guides are pure domain functions** and report missing landmarks instead of drawing partial constructions.
- **The editor prefers a live preview resolver during drag**, so guides and values follow the drag without polluting
  undo; commits happen once on pointer up.
- **Snapshots clone the scoring profile**, so historical scores stay interpretable.
- **Viewport maths is pure** (`domain/geometry/viewport.ts`): zoom is cursor-anchored, pan is bounded, the image can
  never be lost, and none of it can affect a measurement.
- **Data outlives the build:** record-level and file-level versions are independent; migrations are additive.
- **An import never guesses:** colliding ids resolve through `skip` (default) / `replace` / `copy`, chosen in the
  import dialog. Payloads are validated and decoded before any write, the write is one transaction, and failures roll
  back with a message. The summary reports conflicts, skipped records and foreign owners.
- **A stored blob belongs to one analysis.** Duplicates copy their blobs; deletion removes a blob only when no other
  analysis references it. This was a silently destructive bug before this iteration.
- **App settings live in `localStorage`** (synchronous hydration) and are carried into backups explicitly; the
  IndexedDB `settings` store is reserved for scoped user preferences. Only a `replace` import restores settings.
- **Precision aids are explicit, not corrective:** zoom/pan are display-only; snapping uses a screen-space tolerance
  through the live viewport, draws the alignment with normal overlay primitives, and is disabled with Alt.
- **Errors are typed and visible.** No swallowed detector/clipboard failures; the UI always has a manual path.
- **A missing input is one row.** `ScoreReport.missing` is keyed by `kind:id` and names the pillars and regions that
  wait for the input; the engine does not truncate, and a view that shows part of the list says how much it left out.
- **The runtime's log level is the runtime's.** MediaPipe / TensorFlow Lite stderr lines are routed by their own
  severity prefix; a line that is not recognised stays an error.
- **No measurement, no recommendation.** A view is suggested only from a measured yaw; at import, roles are handed out
  in a fixed order and confirmed by the user.
- **One writer for analyses.** `patch` hands every new state to the save queue; only the queue calls the repository,
  one record at a time, newest state per analysis. When the page is hidden the write is issued in the same task *and*
  the state is copied to a `localStorage` journal; at the next start a leftover entry is applied only to a record that
  still exists and is still a version the change was made from. The journal carries the guarantee: since writes are
  conditional (next point) the write issued while the page is being hidden does not complete in Chromium.
- **A write never replaces a version its tab has not seen.** Every stored write carries an id; a tab remembers the
  stored states its copy was made from, and the adapter reads, checks and puts in one transaction. A refused change
  is kept in its tab (and in the journal) until a person chooses: keep both, use the other version, overwrite. No
  clock decides, nothing is merged, the app never chooses, and notices between tabs are only a hint.
- **Synthetic tests are named as such.** The browser suite runs on renders of one head scan and proves that the
  pipeline runs. Accuracy claims need `npm run test:photos`. Nothing private or large is committed.
- **Dependencies that run next to a photograph are measured before they are trusted** — what they compute and what
  they send (`docs/mediapipe-benchmark.md`, `e2e/synthetic/third-party.e2e.ts`).
- Tooling: TypeScript pinned to 5.9 (Next 15 toolchain), `next.config.mjs`, Tailwind 3.

## 5. Branch and commits

Branch: `arena/893f138f-psl-rating`, created from `main` at `9306ba8`. That commit is the merge of the earlier working
branch `arena/3fc77b43-psl-rating` (PR #1), which is therefore fully contained in `main` and is no longer pushed to.
Nothing from this branch has been merged; no pull request is open.

```
(newest)  docs: MediaPipe benchmark, landmark-visibility and scoring-semantics proposals, project state
          test(e2e): browser harness in the repository — synthetic suite, real-photograph validation, benchmark
a4b4e33   fix(store): make the last change survive reload, tab close and navigation
a3ccca9   docs: record the 2026-11-11 audit — open decisions, non-frontal evidence, verification
bd8831d   fix(import): assign view roles from a measured pose; fit the editor to the window
164f1b9   fix(detection): route MediaPipe runtime logs by their own severity
f5802e4   fix(scoring): list each missing input once and stop truncating the list
9306ba8   Merge pull request #1 from Forestnut/arena/3fc77b43-psl-rating
```

Run `git log --oneline -8` for the authoritative list.

## 6. Completed in the last iteration

1. **Clipboard** — `lib/clipboard.ts` never rejects (async API → `execCommand` → resolved failure, guarded against a
   throwing `navigator.clipboard` getter and synchronous throws); `CopyButton` falls back to a manual-copy dialog.
   Root cause of the reported `NotAllowedError`: an unhandled rejected promise at two call sites.
2. **Detection** — pipeline rebuilt around plausible causes of `detect()` failing: canvas input instead of raw
   bitmap, serialised calls, GPU→CPU retry at inference, model probing with TTL, load timeout with typed error, bitmap
   closed on every path, diagnostics panel, and now a **self-test** that runs the real detector on a generated image.
3. **Geometry** — cursor-anchored zoom, bounded pan, double-click reset, viewport reset on image change, markers that
   keep their screen size under zoom, single-chip measurement labels, guide labels inside the frame.
4. **Persistence** — schema v2 with in-place migration, ownership/visibility on records, scoped settings, portable
   export v2 with per-record migrations, storage description in Settings, import summary with skipped records.
5. **UX** — editing tools on the canvas and measurement tools in their panel, diagnostics behind a disclosure,
   detection errors classified as "no face" / "unavailable" / "failed" instead of one alarming message.

### Iteration 3 (2026-11-08)

6. **Data integrity** — import-conflict policy (`skip`/`replace`/`copy`) with a chooser dialog; payload validated and
   decoded before the transaction; rollback with an explicit message; export reports unreadable records; duplicate
   analyses copy their blobs; deletion only removes unreferenced blobs; settings travel in backups; corrupt base64 is
   reported per record.
7. **Detection** — the mesh → landmark mapping is now a pure, tested function (it had dropped every pupil landmark on
   468-vertex meshes); probes report HTTP status and content type (an HTML page served with 200 is now a failure);
   load timeout; minimum image size; "Reset detector" action; coordinates still in image pixels.
8. **Editor precision** — 4× loupe around the active point, snapping to the symmetry axis / neighbour alignment with a
   dashed indicator + HUD label and Alt override, `F` centres the selection (exact through the screen CTM), mouse
   pan/wheel zoom bounded, `touch-action: none` so touch drags don't scroll the page, adjusted landmarks now share the
   "human" tone.

Verification performed: `tsc --noEmit` clean; **220 tests / 15 files** (migrations, import policies, settings
round-trip, mesh mapping, snapping, viewport centring, measurement invariance); production build green; 10 routes
return 200. Interaction and inference remain unverified (see §7).

### Audit pass (2026-11-11)

9. **Scoring** — an absent input is listed once, with the pillars and regions that use it, and the list is no longer
   cut at 25 rows (it showed duplicates and hid 21 inputs on a front-only analysis). The explanation trail prints the
   provenance mix as shares and describes the profile's real missing-data policy. Engine 0.5.1; no score changed.
10. **Detection** — the `INFO: Created TensorFlow Lite XNNPACK delegate for CPU.` console error was the runtime's
    normal progress line arriving through `console.error`; runtime lines are now routed by their own severity. A failed
    GPU delegate is remembered; the CDN is contacted only when the local model is missing.
11. **Import / editor** — a freshly imported photograph is no longer filed as "three-quarter" from placeholder figures;
    a multi-file selection gets distinct roles; the editor fits the window.
12. **Evidence, no code** — landmarks in non-frontal views (hidden points written as detected, yaw under-read, no
    profile detection) and a privacy finding (the MediaPipe runtime reports usage metrics to Google). Both wait for
    the owner (§7, §8).

Verification performed: `tsc --noEmit` clean; **263 tests / 17 files**; production build green (24 route entries); and
for the first time the production build was driven in headless Chromium with the real model — import, detection in
three views, a landmark drag with undo / redo / reload, Scoring, 17 page routes (200), the missing-model path. The
input images were renders of one 3D head scan: this shows that the pipeline runs, not that it is accurate on
photographs (see `docs/development-log.md`).

### Second pass (2026-11-11 / 12, this one)

13. **Autosave** — the last change now survives an immediate reload, navigation or closed tab (0 of 12 before, 24 of
    24 after, in Chromium). One save queue replaces the timer; deleting, wiping and importing can no longer be undone
    or overwritten by a pending save.
14. **Browser harness** — the one-off scripts became `e2e/`: a 48-test synthetic suite, a real-photograph validation
    that reports per-landmark error against hand-placed reference points, and a MediaPipe benchmark. Fixtures are
    fetched on demand and checksum-verified; no photograph, model, scan or render is committed.
15. **MediaPipe 1.2.2 against 0.10.35** — measured: identical landmarks to the last bit, the same failures, no
    advantage in speed or memory for 1.2.2, and a usage report to Google that 0.10.35 does not make.
    Recommendation: pin 0.10.35. **The dependency was not changed.**
16. **Two design proposals, nothing built** — landmark visibility (`detected` / `estimated` / `unavailable`) and
    scoring semantics (states of an input, two coverage figures, custom metrics, adjusted-landmark confidence).

Verification performed: `tsc --noEmit` clean; **306 unit tests / 19 files**; production build green; **48 browser
tests / 7 files** against the production build, from an empty cache in a fresh sandbox. The same source with
`@mediapipe/tasks-vision` 0.10.35 in a scratch copy: build and all 48 browser tests pass. All browser input is
synthetic; no photograph has been run.

## 7. Known limitations and open risks

- **The MediaPipe runtime reports usage metrics to Google** (1.2.2: version, task type, counts and timings; no image,
  no landmarks; the request exposes IP, browser and the app's origin). It contradicts the "no telemetry" rule and the
  package's notice puts user consent on the app. Measured against 0.10.35, which reports nothing and computes the same
  landmarks: `docs/mediapipe-benchmark.md` recommends pinning it. **Decision pending; dependency unchanged.**
- **The delegate changes the landmarks.** The same image gives positions up to 5.6 px apart (frontal, 1024 px image)
  on the CPU and the software-GPU delegate, up to 19 px at 60° — in both MediaPipe builds alike. FaceLab tries the GPU
  first, so two machines can measure one photograph differently. Unexamined on real GPUs.
- **Detection is unreliable away from the frontal view.** Hidden far-side points are written as `detected` with normal
  confidence from about 10° of yaw; the measured yaw under-reads; a true profile is not detected, so the side view is
  manual. The symmetry read-out of a 40° render is 12.79 % for a head that reads 0.24 % frontally.
- **Accuracy on real photographs is unmeasured.** Every browser observation so far used renders of one 3D head scan
  (bald, eyes closed). Irises, eye aperture and hairline have not been exercised at all.
- **Browser checks are repeatable, not automatic.** `npm run test:e2e` exists; nothing runs it for you (no CI). It is
  Chromium with software WebGL: no real GPU failure, no real-hardware timing, no touch, no other engine. It covers one
  drag path — not the loupe, the snapping indicator, measurements, guides or keyboard nudging.
- **Scoring semantics that need a decision:** metrics of a view that was never imported are not counted in their
  pillar; overall coverage takes the last weight seen for an input; a front-only analysis can score 9.35 / 10 from 61 %
  of the model under `renormalize`; custom metrics never enter a pillar; an adjusted landmark keeps the detector's
  confidence.
- **Two tabs on the same analysis are detected, not merged.** The second save is refused, both versions are kept and
  the tab asks which to keep. Limits: Chromium only; without `BroadcastChannel` a tab finds out at its next write or
  when it becomes visible again; a tab still running a build from before 2026-11-17 writes unconditionally; following
  another tab's version clears the editor's undo steps. A crash or killed tab (no page-hide event) can still lose up
  to the quiet period of the save queue — 450 ms, two seconds at most.
- **Pressing Detect again discards hand-placed and hand-corrected points of that view** — only custom landmarks are
  kept (`toLandmarkSet`). One undo step while the page is open; gone after a reload. Not fixed, not asked for yet.
- With only a front photograph, 21 of the 30 side metrics appear nowhere — not even as missing — and the "Side
  harmony" pillar is empty (`docs/design/scoring-semantics.md` §1).
- The model file `public/models/face_landmarker.task` is not vendored (404 in a fresh checkout), so detection needs
  the download from the README or the CDN fallback — which could not be observed succeeding from the sandbox.
- The role of an imported photograph is not inferred from the picture.
- **Single-owner only.** `ownerId`/`visibility` are written but nothing enforces access; no share file, no merge,
  no conflict handling, no image namespace. Those are decisions still to be made with the product owner.
- Pixel units only; no absolute calibration; overlay density is not tuned for small faces.
- No mirror-pair editing and no pinch zoom; zoom is wheel/buttons, pan is pointer drag. Landmark search exists in the
  Landmarks panel; `F`/the crosshair button centre the selected point.
- No DOM test environment: editor interaction is covered by pure-function tests (viewport, snapping, centring,
  measurement invariance), never by simulated pointer events. Treat "feels right" as untested until a human says so.
- Import defaults to *keep mine*; a user restoring their own backup must choose *Replace* explicitly.
- Editor preferences (tool/layer/zoom) are not persisted between visits.
- AI calls are unverified (no keys in this environment); streaming and citations are missing.
- No retry/rollback UI for a partially failed import (the summary explains what was skipped).

## 8. Current priorities

Finish the core product properly, one module at a time; UX is part of each task, not a later phase. Everything in this
list is still inside "the instrument" — no new modules.

1. **Owner decisions** (nothing below proceeds without them):
   - which MediaPipe release — recommendation: pin 0.10.35 (`docs/mediapipe-benchmark.md` §13);
   - the five questions at the end of `docs/design/landmark-visibility.md`;
   - decisions D1–D7 in `docs/design/scoring-semantics.md` §10;
   - whether *Detect* should keep hand-placed points; what two tabs on one analysis should do; default delegate.
2. **Real photographs.** A handful, consented, with hand-placed reference points, run through `npm run test:photos`
   — and through the benchmark. Until then every statement about detection quality is about a rendered scan.
3. **View-aware detection**, in the order of the design's plan: experiment in the harness → pure pose and visibility
   functions → states shown in the editor → near/far side → metric pose ranges (the step that moves scores).
4. **Scoring semantics**, in the order of that design: states and reasons with two coverage figures (no score
   changes) → "partial model" in the headline → the rules that move numbers.
5. **Mirror-pair editing**, placement guidance, visual explanation of geometry — unchanged from before, after 1–4.
6. **Only then** consider sharing/accounts boundaries (still not implementation without an explicit decision).

## 9. Exact next task

**Collect the decisions listed in §8.1.** Then, depending on the answers:

1. *If "pin 0.10.35":* `package.json` → `"@mediapipe/tasks-vision": "0.10.35"` (no caret); `npm install`, then
   `npm ci` so that `postinstall` refills `public/mediapipe/wasm`; `npm run typecheck && npm test && npm run test:e2e`
   (the third-party spec then asserts that no usage report is attempted); remove the exception from
   `PROJECT_GUIDELINES.md` §8.2 and the caveat from `README.md`.
2. *Safe to start on a go-ahead for the visibility design, changes nothing a user sees:* step 1 of its plan — in
   `e2e/`, render the scan at 0…70° in 5° steps, fit the yaw calibration, and compare a mesh-based visibility test
   with the known occlusion of the scan. The outcome decides whether §5.2 of the design holds.
3. *Safe to start on a go-ahead for the scoring design, moves no score:* step 1 of its plan — input states and
   reasons in `ScoreReport`, pillars that enumerate the profile's inputs, two coverage figures; a test that every
   fixture's scores equal those of engine 0.5.1.

Do not change scoring maths, the dependency or the landmark model without the corresponding answer. Do not start
sharing/auth/cloud work.

## 10. Running and verifying

```bash
npm install            # postinstall syncs MediaPipe WASM into public/mediapipe
npm run typecheck      # must be clean
npm test               # 306 tests / 19 files at the time of writing; needs no browser
npm run test:e2e       # builds, then 48 browser tests on synthetic images (about 4 minutes); see e2e/README.md
npm run test:photos    # FACELAB_REAL_PHOTOS=/folder — reference landmarks on your photographs; skipped without it
npm run bench:mediapipe  # compares MediaPipe builds (about 12 minutes); results: docs/mediapipe-benchmark.md
npm run build          # stop `next dev` first — both use .next
npm run dev            # Next dev on 0.0.0.0:3000 (live preview)
```

- **Never run `next build` while `next dev` is running**: the build wipes `.next` and the dev server starts 500-ing.
- Detection needs a browser. To gather evidence: open an analysis → Quality tab → open *Detector diagnostics* →
  **Test pipeline**, then copy the report. It names the failing stage (WASM, model, inference) and the environment,
  and now includes what the runtime wrote to its log.
- The browser suite needs Chrome/Chromium/Edge (or `FACELAB_E2E_INSTALL_CHROMIUM=1` on Linux) and the model file.
  In a sandbox that cannot reach `storage.googleapis.com`, obtain `face_landmarker.task` elsewhere, check its SHA-256
  against `e2e/support/env.ts` and pass it with `FACELAB_MODEL_PATH`. Everything else is fetched and cached by the
  harness (`e2e/.cache`, ignored by git, wiped between sandbox sessions).

### Manual checklist

Still a human's job. The browser suite covers parts of items 1, 2 and the persistence in 7–9 — **Detect** (not the
self-test), one drag with undo / redo, and survival of an edit across reload — on rendered images, never on a real
photograph.

1. Open an analysis with a real photograph; press **Detect**; then *Detector diagnostics → Test pipeline* and copy the
   report. Expected: either landmarks appear, or a typed message naming the stage.
2. Drag a landmark: the loupe should follow it, values in the Measurements panel should update live, and releasing
   should create exactly one undo step.
3. Zoom with the wheel over a landmark: the geometry under the cursor must stay under the cursor; the point markers
   and labels must not grow. Double-click resets.
4. Hold a drag near the symmetry axis: a dashed line plus "snapped · symmetry axis" appears; hold Alt and confirm it
   disappears and the point moves freely.
5. Select a landmark and press **F** (or the crosshair in the landmark card): the view should centre on it.
6. Pan by dragging the background; try to lose the image (it should be bounded). Try on a touch device if available.
7. Duplicate an analysis, then delete the original: the copy's photograph must still render.
8. Export a backup, delete all local data, import it with *Replace*: settings, analyses and images should return.
9. Import a second backup containing a colliding id with *Keep mine*: nothing existing may change.
- Clipboard cannot be verified headlessly; the fallback dialog is the guarantee.
- Keep docs in sync: this file (state/next task), `docs/development-log.md` (what was verified vs not),
  `docs/roadmap.md` (status markers), `docs/audit.md` (status table + post-audit notes), `PROJECT_GUIDELINES.md` (rules).
- Commit on the branch the session was given (now `arena/893f138f-psl-rating`) with a message saying what changed
  **and what was verified**. Push to that branch only.
