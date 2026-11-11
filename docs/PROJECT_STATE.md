# FaceLab — project state

Handover document. A new session should be able to continue from this file plus the repository alone.
Last updated: 2026-11-11 (audit pass: missing-input list, detection runtime, import roles; first browser-driven run).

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
src/lib         persistence/ (contracts, IndexedDB adapter, migrations, portable export), image decode/encode,
                detection (MediaPipe), settings, export (JSON/CSV/Markdown), clipboard, object-URL cache
src/store       zustand: analysis (single write path, undo/redo, autosave), settings, ui
src/ai          provider catalogue + browser transport for /api/ai (no prompts, no secrets)
src/server      credential vault, provider transport, prompts, HTTP helpers (server-only)
src/hooks       useAnalysisData (memoised computation), useAI
src/components  ui primitives, layout shell, analysis panels, editor (canvas, panels), metric & feature views
src/app         App Router pages + /api/ai handlers (composition only)
tests           vitest, node environment; fake-indexeddb for persistence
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
| Persistence | Solid | schema v2, ownership, portable v2, explicit import-conflict policy, blob-ownership guard, tested against a real v1 database |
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
- Tooling: TypeScript pinned to 5.9 (Next 15 toolchain), `next.config.mjs`, Tailwind 3.

## 5. Branch and commits

Branch: `arena/893f138f-psl-rating`, created from `main` at `9306ba8`. That commit is the merge of the earlier working
branch `arena/3fc77b43-psl-rating` (PR #1), which is therefore fully contained in `main` and is no longer pushed to.

```
(this commit)  docs: record the 2026-11-11 audit — open decisions, non-frontal evidence, verification
bd8831d  fix(import): assign view roles from a measured pose; fit the editor to the window
164f1b9  fix(detection): route MediaPipe runtime logs by their own severity
f5802e4  fix(scoring): list each missing input once and stop truncating the list
9306ba8  Merge pull request #1 from Forestnut/arena/3fc77b43-psl-rating
```

Run `git log --oneline -6` for the authoritative list.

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

### Audit pass (2026-11-11, this one)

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

## 7. Known limitations and open risks

- **The MediaPipe runtime reports usage metrics to Google.** `@mediapipe/tasks-vision` 1.2.2 posts a small protobuf
  to `odml.pa.googleapis.com` every 60 s while a detector instance is alive. No image or landmark data, no switch in
  the API, and it contradicts the "no telemetry" rule. Undecided: pin 0.10.35 (tried in a scratch copy, works), block,
  or disclose. `docs/audit.md`, notes of 2026-11-11, item A.
- **Detection is unreliable away from the frontal view.** Hidden far-side points are written as `detected` with normal
  confidence from about 10° of yaw; the measured yaw under-reads; a true profile is not detected, so the side view is
  manual. The symmetry read-out of a 40° render is 12.79 % for a head that reads 0.24 % frontally.
- **Accuracy on real photographs is unmeasured.** Every browser observation so far used renders of one 3D head scan
  (bald, eyes closed). Irises, eye aperture and hairline have not been exercised at all.
- **Browser checks are not automated.** The headless run of 2026-11-11 is a one-off procedure with scripts outside the
  repository; nothing replays it. Software WebGL only: no real GPU failure, no real-hardware timing, no touch, no
  browser other than Chromium.
- **Scoring semantics that need a decision:** metrics of a view that was never imported are not counted in their
  pillar; overall coverage takes the last weight seen for an input; a front-only analysis can score 9.12 / 10 from 61 %
  of the model under `renormalize`; custom metrics never enter a pillar; an adjusted landmark keeps the detector's
  confidence.
- **Autosave is debounced (450 ms) and not flushed when the page is hidden**, so an immediate reload can drop the last
  edit.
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

1. **Owner decisions from the 2026-11-11 audit** (nothing proceeds on these without an answer):
   MediaPipe usage metrics; the design for view-aware landmarks; what coverage counts; whether custom metrics score;
   confidence of adjusted landmarks; flushing the autosave on page hide.
2. **View-aware detection** (once agreed): yaw from the canthal vector, a pose-derived state per detected landmark
   (`visible` / `estimated` / `hidden`), near-side selection, and a rule for which metrics a three-quarter view feeds.
3. **A real-photograph check** — a handful of consented photographs with hand-placed reference points; without it,
   "detection works" means "detection runs".
4. **Mirror-pair editing** — moving a landmark optionally moves its homologue about the estimated axis; pure maths,
   testable without a browser.
5. **Placement guidance** — the next missing landmark, its description and a sensible crop, so manual placement of 51
   points stops being a memory test. This matters more now that the profile view is known to be manual.
6. **Explain the geometry visually** — per-metric construction explanations, label de-collision on small faces.
7. **Only then** consider sharing/accounts boundaries (still not implementation without an explicit decision).

## 9. Exact next task

**Collect the decisions, then make detected landmarks view-aware.** Do not start step 2 before step 1 is answered.

1. Ask the owner about `docs/audit.md` (notes of 2026-11-11), items A–E, and the proposed direction for non-frontal
   landmarks. If the answer to A is "pin": set `@mediapipe/tasks-vision` to exactly `0.10.35`, refresh the lockfile,
   re-run the checks and remove the exception from `PROJECT_GUIDELINES.md` §8.2.
2. `domain/landmarks/visibility.ts` (pure): yaw from the outer-canthi 3D vector; `landmarkState(def, yaw)` returning
   `visible | estimated | hidden` from per-landmark thresholds (far-side contour points first). Tests with the figures
   in the audit as fixtures.
3. `mapMeshToLandmarks`: take the measured pose, drop hidden points (they become "missing"), mark estimated ones with
   lower confidence and a distinct provenance label. Tests: a hidden point is never emitted; a frontal mesh is
   unchanged.
4. UI: the editor says how many points were withheld and why; the guided placement picks them up.
5. Re-run `npm run typecheck`, `npm test`, `npm run build`; repeat the browser run if the harness is available; update
   this file, the roadmap, the log.

After that: mirror-pair editing (`domain/geometry/mirror.ts`, a `Mirror` toggle in the selected-landmark card, one undo
step for both points), as described in the previous version of this section.

Do not start sharing/auth/cloud work. If a product decision is needed, ask first.

## 10. Running and verifying

```bash
npm install            # postinstall syncs MediaPipe WASM into public/mediapipe
npm run typecheck      # must be clean
npm test               # 263 tests / 17 files at the time of writing
npm run build          # stop `next dev` first — both use .next
npm run dev            # Next dev on 0.0.0.0:3000 (live preview)
```

- **Never run `next build` while `next dev` is running**: the build wipes `.next` and the dev server starts 500-ing.
- Detection needs a browser. To gather evidence: open an analysis → Quality tab → open *Detector diagnostics* →
  **Test pipeline**, then copy the report. It names the failing stage (WASM, model, inference) and the environment,
  and now includes what the runtime wrote to its log.
- The 2026-11-11 browser run used headless Chromium (`puppeteer-core` + `@sparticuz/chromium`) outside the repository,
  with the model served by request interception. It is described in `docs/development-log.md`; it is not a script in
  this repository.

### Manual checklist

Still a human's job. The headless run of 2026-11-11 touched only parts of items 1 and 2 — **Detect** (not the self-test)
and one drag with undo / redo / reload (not the loupe) — on rendered images, never on a real photograph.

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
