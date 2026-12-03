> **Archived 2026-12-02.** This document records the first development passes (November 2026) and is kept for
> history. It is no longer maintained; the current direction is [`docs/roadmap.md`](../roadmap.md) and the map of all
> documents is [`docs/README.md`](../README.md).

# FaceLab — project state

Handover document. A new session should be able to continue from this file plus the repository alone.
Last updated: 2026-11-26 (eighth pass — **the product pass**: six settings that wrote a value nothing read are now
wired or removed, photographs of an existing analysis can be added, replaced and removed in place with everything
that depended on them cleared and an undo that restores it, text meets WCAG AA on every surface, one type scale and
one page frame, focus stays inside a modal, and the command palette runs actions. Scoring, detection, the landmark
model, stored record shapes and dependencies untouched; nothing merged, no pull request opened. §6, "Eighth pass".
Seventh pass before it, 2026-11-26: stability and data integrity — a reported data-loss race in "Keep both"
reproduced by a test and fixed, an export that could omit the newest changes fixed, orphaned photographs after a
failed copy cleaned up. Sixth pass before it: validation before review — the pose calibration measured in the
harness, a checklist for a real phone written and not run, `hiddenInProfile` examined, every limit of saving listed
in one place, the six open decisions gathered with what each answer does. Fifth pass before it: every view usable on
a phone, with touch handling in the editor; the false "Unsaved change restored" notice fixed; the removal model
checked; D2, D5 and the "partial" label worked through with numbers. Fourth pass before it: detection measured
against hand-placed landmarks on the MUCT photographs; a landmark a person removed stays removed through Detect;
every change is journaled when it is made, one journal slot per tab.

| Question | Read |
|---|---|
| What is this product, and what must not break architecturally? | §1, §2 |
| What works today, module by module? | §3 |
| Why does it work that way? | §4 |
| Where did the last iteration stop? | §5, §6 |
| What is broken or unverified? | §7 |
| What should I do next? | §8, §9 |
| How do I run and verify it? | §10 |

Rules that must survive any change: [`PROJECT_GUIDELINES.md`](../../PROJECT_GUIDELINES.md).
Module-level critique and improvement ideas: [`docs/archive/audit.md`](./audit.md).
Phased plan: [`docs/archive/roadmap-2026-11.md`](./roadmap-2026-11.md). History of what was verified: [`docs/archive/development-log.md`](./development-log.md).
Designs: [`docs/design/scoring-semantics.md`](../design/scoring-semantics.md) — the part that moves no score is built
(engine 0.5.2); the rules that move scores wait for the owner. [`docs/design/landmark-visibility.md`](../design/landmark-visibility.md)
— a proposal; nothing of it is built. Its first experiment has been run and went against it:
[`docs/research/mesh-visibility-experiment.md`](../research/mesh-visibility-experiment.md). Measurements behind the MediaPipe pin: [`docs/research/mediapipe-benchmark.md`](../research/mediapipe-benchmark.md).
**The decisions that wait for the owner, on one page:** [`docs/decisions-before-release.md`](../decisions-before-release.md).
**Written in the sixth pass:** [`docs/research/pose-calibration.md`](../research/pose-calibration.md) (every head angle the app reads,
against the rotation applied — measured on one scan), [`docs/phone-test-checklist.md`](../phone-test-checklist.md)
(for a real device; not run), [`docs/saving-limits.md`](../saving-limits.md) (every known limit of autosave, recovery
and two tabs).
**Decision papers of the fifth pass, each ending with what it asks of the owner:**
[`docs/design/scoring-decisions.md`](../design/scoring-decisions.md) (D2, D5, the 80 % label — with numbers),
[`docs/design/first-snapshot.md`](../design/first-snapshot.md) (the empty first automatic snapshot),
[`docs/design/landmark-visibility-sources.md`](../design/landmark-visibility-sources.md) (where occlusion information
could come from, and how it would be validated), and §1 and §6 of
[`docs/research/real-photo-evaluation.md`](../research/real-photo-evaluation.md) (MUCT's terms; COFW).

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

**Detection.** `src/lib/detection.ts`, on `@mediapipe/tasks-vision` pinned to exactly 0.10.35: canvas input ≤1024 px,
serialised calls, model URL probing (`available | missing | blocked | unknown`), load timeout, typed `DetectionError`
(`invalid-input | unsupported-environment | wasm-load | model-load | inference | no-face`), copyable diagnostics and a
`runDetectionSelfTest()` that runs the real pipeline on a generated image. Model URLs are tried in order (the CDN
only when the local model is missing or fails to load). The runtime's stderr is routed by its own severity prefix
(`src/lib/detectionLog.ts`) and kept for the report.

- **Delegate.** The CPU is the default; the GPU is used only when somebody picked it in Settings → Detection
  (`detection.delegateChosen`), and only then can a failing GPU fall back to the CPU. Every run records the delegate it
  ran on and the one that was asked for (`LandmarkSet.detection.delegate`, `.requestedDelegate`).
- **Detect merges.** A run replaces points whose `source` is `detected` and keeps everything a person placed or
  corrected (`mergeDetection`); a result that arrives after the analysis or the image changed is discarded.
- **A removal is recorded.** A landmark a person removed is written into the set (`LandmarkSet.removed`, with the
  point as it was) and a run leaves it out until a person places it, puts it back, or allows detection for it
  (`domain/landmarks/removal.ts`).
- **Measured on real photographs once** (MUCT, studio, up to about 21° of yaw): frontal median error 3.6 % of the
  interpupillary distance, 90th percentile 9.6 %; all 1420 points annotators marked hidden were returned as detected
  (`docs/research/real-photo-evaluation.md`).
- **Open:** the mapping has no notion of a point hidden by the head's rotation (§7).

## 3. Module status

| Module | Status | Notes |
|---|---|---|
| Persistence | Solid | schema v2, ownership, portable v2, explicit import-conflict policy, blob-ownership guard, tested against a real v1 database; durable autosave (one save queue; every change journaled when it is made, one slot per tab; write brought forward on page hide); a page that dies without any event is covered — a browser or machine that dies before `localStorage` reaches the disk is not; two tabs on one analysis are detected — a write is conditional on the stored version, a refused change is kept and a person chooses |
| Browser harness | Solid for what it covers | `npm run test:e2e` (203 tests, synthetic renders; 99 of them every view at phone widths by emulated touch), `npm run eval:muct` (3755 hand-annotated photographs you download; measured once; not to be run while the dataset's terms are unresolved), `npm run test:photos` (reference landmarks on your photographs), `npm run bench:mediapipe`, `npm run exp:visibility` (two experiments, not tests: mesh visibility and the pose calibration, which is held to its committed record); Chromium only, no CI |
| Geometry core | Solid | deterministic, pure, 91 metrics; pixel units only (no absolute calibration) |
| Landmark editor | Solid | guides, annotated measurements, metric focus, bounded zoom/pan, 4× loupe, snapping with indicator, centre-on-point (`F`), annotation toggle; touch: tap selects within reach, drag moves the selected landmark or pans, pinch zooms, cancel commits nothing (emulated touch only) |
| Measurement tools | Solid | 8 kinds incl. ratio/parallel/perpendicular/symmetry; one chip per measurement |
| Detection (MediaPipe) | Runs end to end; unreliable off-frontal | 0.10.35 pinned, CPU by default, delegate recorded, Detect keeps a person's points. Observed in headless Chromium with the real model on rendered images: frontal works; from 10° of yaw hidden far-side points are still written as `detected`; a true profile is not detected. On real photographs (MUCT, studio, yaw up to about 21°; `docs/research/real-photo-evaluation.md`): a face found in 3755 of 3755; frontal median error 3.6 % of the interpupillary distance, 90th percentile 9.6 %; eyes and mouth 2–3 %, inner brow ends, alar base and chin 5–10 %; every one of 1420 points annotators marked hidden was returned as detected. Unmeasured: larger turns, real occlusion, photographs outside a studio, differences by age or skin tone, 11 of the 45 detectable landmarks. A landmark a person removed stays removed through Detect |
| Scoring / PSL | Solid; says what it rests on; rules that move scores are open | profiles, reliability, overrides, explanation trail, snapshots. Engine 0.5.2: every input has a state and a sentence, pillars list every input the profile asks for, model and photo coverage, "partial model" label, custom metrics labelled "not scored", source photograph kept. No score moved (216 scenarios against a 0.5.1 record). Open: §7, §8 |
| Harmony / Angularity / Dimorphism | Basic–Solid | metric explorers; limited spatial explanation |
| Features | Partial | manual + AI ratings with provenance; no crops/anchors |
| AI integration | Solid technically, unverified live | server-side keys, 6 providers, consent gate, strict JSON |
| FaceGPT | Basic–Solid | grounded context; no streaming, no citations |
| Compare / History | Basic–Solid | delta tables, snapshot timeline; no visual diff |
| Photographs of an existing analysis | Solid | add / replace / remove a view in place, without creating a second analysis; a new photograph clears that view's landmarks, the measurements using any of them and the interpretations about them (one rule, `src/lib/imageChange.ts`); the undo restores photograph and measurements from the blob kept for it, and a start-up takes back a blob a reload left behind (`sessionStorage`). 18 unit tests over the real store |
| Visual system | Solid by measurement | one type scale (3xs…4xl) and one `Page` frame across 14 screens; text meets WCAG AA on canvas, panel and raised (faint 5.37 / 5.13 / 4.83; muted 7.59 / 7.24 / 6.82); disabled controls keep a legible colour instead of `opacity`; `tests/contrast.test.ts` reads the palette from `globals.css` and fails under AA. Not reviewed on a real screen at every breakpoint |
| Library / Profiles / Settings | Solid | formulas, prompt library, provider config, data round-trip; every switch in Settings either changes behaviour or was removed (`ui.density`); two remain offered without effect and are listed in §7 |
| Editor UX | Improving | toolbar decluttered (measurement tools moved to their panel), diagnostics behind a disclosure; overlays and landmark labels open as Settings says |
| Small screens | Solid in emulation, upright | 17 routes at 320–430 px fit and work by touch; tables as blocks; 99 browser tests. No real device used — a checklist for one is written (`docs/phone-test-checklist.md`). Landscape is untested; one emulated look found the width fitting and the photograph small (§7) |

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
- **An input has one state and one sentence, written by the engine.** `no-view` (add a photograph), `missing-landmark`
  (place a point), `unrated`, `not-scored` are different things to do, and a screen never words them itself.
- **Coverage is two figures and is computed the way the score is** — per layer, with that layer's weights, blended by
  the profile: model coverage (of the whole model) and photo coverage (of what the supplied photographs allow).
- **A partial score is labelled, never altered or withheld.** `partial` is display only.
- **"No score moved" is a test, not a claim.** `tests/score-golden.test.ts` compares 216 scenarios with a record made
  by the previous engine in a clean checkout. A rule that moves a number needs the owner's decision, a new engine
  version and a record of its own.
- **A measuring tool gives one answer per photograph.** CPU delegate unless somebody chose the GPU; the delegate is
  recorded with the landmarks.
- **Detection never overwrites a person.** A run replaces detector points only.
- **The runtime's log level is the runtime's.** MediaPipe / TensorFlow Lite stderr lines are routed by their own
  severity prefix; a line that is not recognised stays an error.
- **No measurement, no recommendation.** A view is suggested only from a measured yaw; at import, roles are handed out
  in a fixed order and confirmed by the user.
- **One writer for analyses.** `patch` hands every new state to the save queue; only the queue calls the repository,
  one record at a time, newest state per analysis. Every state is copied to a `localStorage` journal the moment it
  is made — one slot per analysis and tab — and the write follows after a quiet period, or at once when the page is
  hidden. At the next start a leftover entry is applied only to a record that still exists and is still a version
  the change was made from. The journal carries the guarantee, and it does not depend on the page being told that
  it is going away: a crashed or discarded page gets no event, and a write issued while the page is being hidden
  does not complete in Chromium anyway.
- **A write never replaces a version its tab has not seen.** Every stored write carries an id; a tab remembers the
  stored states its copy was made from, and the adapter reads, checks and puts in one transaction. A refused change
  is kept in its tab (and in the journal) until a person chooses: keep both, use the other version, overwrite. No
  clock decides, nothing is merged, the app never chooses, and notices between tabs are only a hint.
- **Synthetic tests are named as such.** The browser suite runs on renders of one head scan and proves that the
  pipeline runs. Accuracy claims need `npm run test:photos`. Nothing private or large is committed.
- **Dependencies that run next to a photograph are measured before they are trusted** — what they compute and what
  they send (`docs/research/mediapipe-benchmark.md`, `e2e/synthetic/third-party.e2e.ts`).
- Tooling: TypeScript pinned to 5.9 (Next 15 toolchain), `next.config.mjs`, Tailwind 3.

## 5. Branch and commits

Branch of the eighth pass: `arena/1c853844-psl-rating`, branched from `main` at `68906bd`.
**Pull request #2 was merged into `main` at `68906bd` on 2026-11-26**, after the sixth pass, at the owner's request;
its branch `arena/893f138f-psl-rating` (created from `main` at `9306ba8`) is therefore fully contained in `main` and
is no longer pushed to. `main` itself is not modified directly — the eighth pass works on its own branch and opens
no pull request.

```
(eighth pass, newest first — every commit pushed to `arena/1c853844-psl-rating`, none merged)
079cc49   type: the classes the scale redefined for elements that set their own size are back to what they were
7d772dd   photographs: one rule for what belongs to a view, shared by the dialog and the store
8b17dda   layout: the eight analysis screens use the same page frame; the new-analysis header no longer promises a second step
fe4e62d   photographs: add, replace and remove a view of an existing analysis, with what depends on it cleared and restorable
3d8a230   palette: three actions beside the destinations
ceef7ef   visual: AA contrast, one type scale, one page frame, and a test that reads the palette
9a777d9   keyboard: focus stays inside modals and the drawer; a phone can switch analyses and open the shortcut list
8f2fb8e   feedback: destructive actions ask first, an empty state says what to do, a save says how it ended
1571d19   settings: six switches that only wrote a value now do something; `ui.density` removed
(seventh pass)
aca7172   fix(store): "Keep both" holds edits made while the decision is carried out; export names changes not yet stored; failed copies leave no blobs
(sixth pass, newest first; one commit after them notes pull request #2 in this file and in the log)
04730e8   docs: state after the sixth pass — what was measured, what was written, what still waits
181000c   browser suite: the Settings test reads the default without a fixed pause
9ff0aed   docs: the six decisions that wait for the owner, with what each answer does
01bbbc3   phones: a checklist for a real device — written, not run
d148c2f   saving: every known limit of autosave and of saving from several tabs, in one list
74dfe57   landmarks: hiddenInProfile examined — an unfinished marker; left unset, comment corrected
f9eb717   settings: the automatic-snapshot label says what the rule does (text only)
7d0f050   docs: mark what the pose calibration measured, and how to run each experiment alone
6674f63   browser suite: the pose the app stores is the pose of the calibration record
1625634   pose calibration: run, record, results, and what was corrected after the first run
095d405   pose calibration: the arithmetic, its unit tests and the experiment — before the first run
17a5804   pose calibration: the protocol, written down before the run
(fifth pass)
741bdc7   docs: state after the fifth pass — what was built, what was only analysed, what waits for a decision
95c0330   datasets: MUCT's terms are unresolved for this project — no pictures, no further use; COFW planned; sources of visibility analysed
3d9df7a   snapshots: the empty first automatic snapshot — reproduced, variants proposed, nothing changed
827097c   scoring: D2, D5 and the "partial" label worked through with numbers — nothing built
7522edf   phones: every view fits and works at 320–430 px; touch handling in the editor
4469e17   tests: control of the landmark-removal model — undo, redo, backup round trips
fac1ca7   autosave: a change another tab is about to save is not announced as "restored"
(fourth pass — hashes: `git log --oneline`)
          fix(store): journal every change when it is made, one slot per tab — a page that dies unannounced loses nothing
          fix(editor): a landmark a person removed stays removed through Detect
          test(e2e): detection against hand-placed landmarks on the MUCT photographs
d8b5219   test(e2e): mesh-visibility experiment — §5.2 of the visibility design measured against the scan
9b94fa3   feat(scoring): engine 0.5.2 — input states, two coverage figures, partial label; no score moved
a820473   fix(store): two tabs on one analysis — a save that would overwrite an unseen version is refused
b1c4415   feat(detection): CPU delegate by default, delegate recorded; Detect keeps a person's points
15e1422   fix(editor): the photograph takes pointer input — placing, adding and panning work
ba676dc   build(deps): pin @mediapipe/tasks-vision to exactly 0.10.35
eb728a7   docs: MediaPipe 1.2.2 vs 0.10.35 benchmark; landmark-visibility and scoring-semantics proposals
bd18556   test(e2e): browser harness in the repository — synthetic suite, photograph validation, MediaPipe benchmark
a4b4e33   fix(store): make the last change survive reload, tab close and navigation
a3ccca9   docs: record the 2026-11-11 audit — open decisions, non-frontal evidence, verification
bd8831d   fix(import): assign view roles from a measured pose; fit the editor to the window
164f1b9   fix(detection): route MediaPipe runtime logs by their own severity
f5802e4   fix(scoring): list each missing input once and stop truncating the list
9306ba8   Merge pull request #1 from Forestnut/arena/3fc77b43-psl-rating
```

Run `git log --oneline -15` for the authoritative list.

## 6. Completed in the last iteration

### Eighth pass (2026-11-26) — the product pass

1. **Settings that wrote a value nothing read.** Motion is applied to the document (`data-reduce-motion`), Overlays is
   read by the screens that draw a construction over a photograph, Landmark labels seeds the editor's toggle, Auto-run
   detection decides whether the editor detects on arrival, Include image decides the initial state of the AI screen's
   attach switch (offered only for a provider and model declared as reading images; attaching stays a separate,
   explicit act), and Request timeout reaches the request. `ui.density`, `analysis.showConfidence`, and
   `privacy.storeImages` are removed from `AppSettings` and Settings UI, with older records and imported backups
   ignoring them (`tests/settings-migration.test.ts`); `Analysis.settings.showConfidence` stays on stored
   analysis records for schema compatibility.
2. **Photographs of an existing analysis (B11).** Add, replace and remove a view in place. The consequences are one
   rule (`src/lib/imageChange.ts`) used by both the confirmation dialog and the store: the view's landmark set, every
   measurement that uses any of its landmarks, and every interpretation about them. The undo restores the photograph
   and what was measured on it from the blob kept for exactly that; the displaced blob is deleted only after `save()`
   confirms the restore (keeping both blobs and the undo state intact on write failure or conflict), and a start-up
   takes back a blob a reload stranded. 23 tests over the real store and rules (`tests/image-change.test.ts`,
   `tests/image-management.test.ts`).
3. **Contrast and visual consistency.** `--faint` from 3.56:1 to 5.37:1 on the canvas (AA met on every surface, in
   both themes); every faded text colour made solid; disabled controls no longer dimmed with `opacity`; one type scale
   replacing 17 ad-hoc pixel sizes, with the handful of elements that set their own size kept at it; one `Page` frame
   across 14 screens. `tests/contrast.test.ts` holds the palette to AA.
4. **Keyboard and feedback.** Tab stays inside modals, sheets and the mobile drawer, and focus returns to whatever
   opened them; a phone can switch analyses and open the shortcut list (`?`); the command palette performs actions;
   destructive actions ask first; a save reports `stored` / `error` / `conflict` instead of an emptied queue.

### Earlier iterations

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
photographs (see `docs/archive/development-log.md`).

### Second pass (2026-11-11 / 12)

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

### Third pass (2026-11-12 … 22)

Details, reproductions and limits of each item: `docs/archive/development-log.md`, entry "third pass".

17. **MediaPipe pinned to exactly 0.10.35** (`ba676dc`). No request to a foreign host on the paths the suite exercises;
    that is evidence for those paths, not a proof about a closed binary.
18. **The photograph takes pointer input** (`15e1422`) — found on the way: the overlay had been `pointer-events: none`
    since `9306ba8`, so the add tool, guided placement and panning by the background were dead.
19. **CPU delegate by default, recorded with every run; Detect keeps what a person placed** (`b1c4415`). Optional
    fields `LandmarkSet.detection.delegate`, `.requestedDelegate`, `settings.detection.delegateChosen`; no schema
    version changed. A `GPU` stored while it was the default reads as CPU.
20. **Two tabs on one analysis are detected** (`a820473`). A write is conditional on the stored version; a refused
    change is kept and a person chooses. `Analysis.revision` and `.writeId` are optional and additive;
    `AnalysisRepository.save` returns an outcome and takes `{ expect, writeId }`; `recover` takes a guard.
21. **Scoring: engine 0.5.2 — what a score rests on, with no score moved.** Every input has one state and one
    sentence; a pillar lists every metric of its category; coverage is two figures computed per layer; a score below
    80 % model coverage is labelled "partial"; custom metrics are labelled "not scored"; a value keeps the photograph
    it was measured on. `ScoreReport.coverage` **changed meaning and value** (front-only fixture: 61.0 % → 55.1 %), the
    missing list is longer (41 → 62 there), and the CSV export gained the columns `measured_on` and `state`.
    Found on the way and fixed: the Scoring page was wider than a phone screen (422 px at 390 px before this work);
    the overview said "0 side-view metrics cannot be evaluated".
22. **Not built, on purpose:** D5 (a corrected landmark counts as placed) — it moves scores and needs a plan with
    numeric-impact tests; whether `penalize` penalises a missing photograph (D2) — only what moves no score was built;
    anything from the landmark-visibility design.
23. **Mesh-visibility experiment — in the harness only, nothing under `src/`.** Step 1 of the visibility design's
    plan: the scan is rendered at 35 known rotations, and a visibility test on the detector's own mesh (§5.2 of the
    design) is compared with what the renderer knows to be hidden. Outcome, 31 poses with a face, CPU: the test
    calls 6 % to 18 % of the hidden mesh vertices and 2 % to 11 % of the hidden landmark readings visible, and 4 %
    to 7 % of the visible ones hidden — the ranges are three ways of counting points close to an edge. **The
    design's check "no hidden point reported visible" is not met,** with no threshold variant and not together with
    the pose table either. Also measured: a face is found up to ±60°, not at ±65° or ±70°; several starting
    thresholds of the pose table are off by 5° to 15°; the near-side inner eye corner is hidden from 55°.
    Everything: `docs/research/mesh-visibility-experiment.md`. **Stopped there:** no pose calibration fitted, no `pose.ts`,
    no `visibility.ts`. New: `e2e/support/mesh-visibility.ts`, `tests/mesh-visibility.test.ts` (26),
    `e2e/visibility/`, `npm run exp:visibility`; the renderer can say whether the camera sees a spot of the scan.

Verification performed: `tsc --noEmit` clean; **563 unit tests / 28 files**; production build green; **83 browser
tests / 9 files** against the production build. Scores: 216 scenarios equal, bit for bit, a record made by engine
0.5.1 in a clean checkout of `a820473`. Mutation checks: 16 mutants of the two-tab code, 16 of the scoring code and
16 of the mesh test each fail at least one test. All browser input is synthetic; no photograph has been run.

### Fourth pass (2026-11-22)

Three of the eight points of the brief; **points 4 to 8 were not started.**

17. **Detection measured against hand-placed landmarks on real photographs.** Nine public datasets surveyed with
    their terms; only MUCT could be obtained. 3755 photographs, 26 landmarks point to point, 8 against a line, 20
    made-up conditions on the 276 frontal ones. Figures and limits: `docs/research/real-photo-evaluation.md`. Nothing of the
    dataset is in the repository. New: `e2e/datasets/`, `npm run eval:muct`, `tests/dataset-evaluation.test.ts`;
    the detector page moved to `e2e/support/detector/`.
18. **A landmark a person removed stays removed.** `LandmarkSet.removed`, `domain/landmarks/removal.ts`,
    `mergeDetection` leaves recorded landmarks out; the list shows *removed*; *Put back*, *Place by hand*, *Allow
    detection*. Two existing tests described the defect and were changed (`redetect.e2e.ts`, one test of
    `tests/detection-merge.test.ts`).
19. **A change survives a page that dies without warning.** Journal on change instead of on hide; one journal slot
    per analysis and tab; start-up reads all slots and the old single slot. Before / after shown by a browser test
    that crashes the renderer 40 ms after a drag.

Verification performed: `tsc --noEmit` clean; **673 unit tests / 30 files**; production build green; **98 browser
tests / 10 files** against the production build; `npm run eval:muct` over all 3755 photographs (917 s);
`npm run exp:visibility` again after the detector page moved — the same headline figures. Mutation checks: four
mutants of the journal code each fail at least one test, one of them also the two new browser tests.

### Fifth pass (2026-11-22)

Seven points. **Two changed the product; one checked earlier work; four are analysis with nothing built.**

20. **Every view usable on a phone** (implemented). 17 routes at 320 / 360 / 375 / 390 / 430 px: as wide as the
    screen, not zoomed out, controls 40 px, no cut text. Metric tables and Compare as one block per metric below
    `md`, with everything the wide table shows. Editor: canvas as tall as the photograph, controls under it, touch
    handling (`src/domain/geometry/touch.ts`: tap selects within reach, drag moves the selected landmark or pans,
    pinch zooms, cancel commits nothing). FaceGPT's saved conversations reachable. `e2e/synthetic/responsive.e2e.ts`
    (99 tests) and the phone helpers of `e2e/support/app.ts`. Desktop compared with the previous build by
    screenshot at four widths.
21. **The false "Unsaved change restored" notice** (implemented). `src/lib/persistence/presence.ts`: a Web Lock
    held while a session has a journal entry tells a live tab from a dead one; start-up sorts journal entries into
    restored / already stored / open elsewhere / conflict / failed and announces only the first.
22. **The removal model, checked** (tests only; no defect found). Ten tests on undo / redo and backup round trips.
23. **Scoring decisions D2, D5 and the "partial" label** (analysis). Variants with numbers, pinned by
    `tests/scoring-decisions.test.ts`; nothing in the engine changed. `docs/design/scoring-decisions.md`.
24. **The first automatic snapshot** (analysis). Root cause reproduced by `tests/first-snapshot.test.ts`; four
    variants; `docs/design/first-snapshot.md`.
25. **Where visibility information could come from** (analysis). `docs/design/landmark-visibility-sources.md`.
26. **MUCT's terms; COFW** (documentation, and one removal). The terms are recorded as unresolved for this project;
    the run no longer draws pictures of photographs; the next evaluation is planned on COFW (CC-BY 4.0).
    "Task D": cannot be confirmed to be the audit's item D — `docs/archive/audit.md`, fifth follow-up.

Verification performed: `tsc --noEmit` clean; **758 unit tests / 34 files**; production build green; **200 browser
tests / 11 files** against that build (691 s), 99 of them the phone spec; the phone spec's checks were each seen to
fail on the defect they are for (the top-bar overflow on the build that had it; a squeezed placeholder; the mutants
of the presence code listed in the development log). Not done: nothing was tried on a real phone.

### Sixth pass (2026-11-26, this one)

Validation before review. **One line of text in Settings is the only thing a user sees differently.** Nothing was
added to the app's logic; scoring, detection, the landmark model, stored data, migrations, export and dependencies
are untouched (`git diff 741bdc7..HEAD -- src` is that label and a comment).

27. **Pose calibration** (experiment in the harness; nothing in the app). `npm run exp:visibility` now runs a second
    experiment: 372 renders of the one scan — yaw −90° to +90° in steps of 1°, pitch and roll ±30° in steps of 1°,
    extreme rolls, 64 combined poses, and the yaw sweep mirrored — each read the way the app reads a head angle, and
    held against the rotation the harness applied. The protocol (poses, truths, ranges, measures, tolerance) was
    committed before the first run; what was corrected after seeing results is listed in the document. Results:
    `docs/research/pose-calibration.md`. In short: the yaw the app stores is 0.83 of the turn up to 35° and 0.74 beyond 55°
    (median error 1.1° / 4.8° / 9.5° / 15.1° by range; one side reads a median of 1.3° less than the other); the
    fallback `yawFromLandmarks` has a median error of 12° to 17°; a face is lost after −58° and +63°; roll is within
    1.3° on a head that is not turned
    and follows the tilted eye line on one that is; for pitch only the change can be checked; a fitted table holds
    for pure turns (4.0°) and not with pitch or roll added (up to 18.1°). **No threshold was moved, no table adopted,
    and a pose reading is not evidence that a landmark is visible.**
    Regression: `e2e/visibility/pose-calibration.record.json` is the committed record; a fresh run has to reproduce
    it within 0.5° inside ±55° of yaw; `tests/pose-calibration.test.ts` (125) recomputes every table and every figure
    of the findings from the record and fails when the document says otherwise; the browser suite holds the pose the
    app stores for two pictures to the record.
28. **A checklist for a real phone** (document; not run). `docs/phone-test-checklist.md`: getting in, selecting and
    moving, two-finger zoom, adding and removing, measurements, scrolling, saving / reload / recovery, upright and
    on its side — each step with what the emulated suite does and does not say about it.
29. **`hiddenInProfile`** (examined; the comment corrected, nothing else). An unfinished marker of the first commit,
    never set; setting it would not withhold a point, would reach a score almost nowhere, and where it does it is
    a scoring change. `docs/archive/audit.md`, sixth follow-up; the counts that conclusion rests on are held by
    `tests/scoring-decisions.test.ts`, the rest of it is read from the code.
30. **The Settings label** (text only). "Freeze a snapshot when changes are saved — at most one every 10 minutes".
31. **The limits of saving, in one list** (document, and six tests of what happens today).
    `docs/saving-limits.md`, 24 limits; four written down for the first time.
32. **The six open decisions on one page** (document). `docs/decisions-before-release.md`. Nothing implemented; no
    dataset downloaded; `npm run eval:muct` not run.

Verification performed, the last time on the sources exactly as committed (`src/`, `e2e/`, `tests/`): `tsc --noEmit`
clean; **891 unit tests / 36 files**; production build green; **202 browser tests / 11 files** against that build
(737 s; 746 s in the run before a pause was taken out of one new test); `npm run exp:visibility` — both
experiments, 267 s, the mesh figures identical to the published ones and the pose readings identical to the record
(six CPU runs in all, each identical to the last digit; one GPU run, which differs and is not held). Seen to fail on a deliberate defect: eleven mutants
of the calibration's arithmetic, seven of the record and the document, one of the browser check of the stored pose,
and one each for the settings test of `save-scope`, the `hiddenInProfile` facts, the label test and the browser test
of the Settings switch. Not checked that way: the test of `saving-limits.md` L16. Every script of `package.json`
was held against its instructions; `npm run lint` does not run (§7). Not done: nothing on a real phone; landscape
only looked at once in the emulation.

### Seventh pass (2026-11-26, this one)

Stability, data integrity, and a review before merge. **Nothing a user sees changed in ordinary use**; two
messages can appear where before there was silence — an export that says a change is not in the file, and an
error when a copy cannot be written. Scoring, detection, the landmark model, stored formats and dependencies are
untouched (`git diff 68906bd..HEAD -- src` is `store/analysis.ts`, `lib/autosave.ts` and one handler in `settings/page.tsx`).

33. **"Keep both" lost edits made while it ran** (reported in a review; **Critical**). The copy was built from
    the state the conflict notice described, the analysis was reset afterwards with `saveQueue.discard` — which
    took whatever the queue held by then, including anything typed during the photograph cloning or the copy's
    write. Reproduced as a failing test first (`tests/keep-both.test.ts`), then fixed: the copy is rewritten
    with the newest queued state, and the decision is closed only when nothing queued is missing from the copy,
    in one task with no `await` between the queue removal and the reset (`dropCurrent`, new in `lib/autosave.ts`;
    `dropCurrent` answers `false` and drops nothing when a newer state was tracked or a write is in flight).
    A failed write of the copy leaves the question open and takes back the blobs it wrote; a copy that could not
    be finished keeps its id, so deciding again rewrites it. Tests: `tests/keep-both.test.ts` (20), six queue
    tests in `tests/autosave.test.ts`, one browser case in `e2e/synthetic/two-tabs.e2e.ts` (**not run here**).
34. **An export could leave out the newest changes without a word** (**High**). "Export everything" reads
    storage; a change waiting for its quiet period, or held after a failed write, was not in the file. Fixed:
    `beforeExport` writes pending changes first and names the analyses whose newest change is not stored; the
    Settings button warns with those names. Held by three tests.
35. **Orphaned photographs after a failed copy** (**Medium**). `cloneImages` and the three copy paths
    (`createAnalysis` from an analysis, `duplicateAnalysis`, "Keep both") now take back the blobs a copy wrote
    when it cannot be stored (`discardClones`).
36. **A detection run that lands after the page changed view or analysis — examined, sound.** Both the
    landmarks and the photographic quality figures are held back by `detectionStillApplies`, and the figures go
    into the image the run started on (found by id). No defect, nothing changed.
37. **Regression review, no defect found**: landmark removal through Detect, manual points kept by a run, the
    editor and measurements, scoring and coverage, import and view roles, history and snapshots, the responsive
    layout, touch handling. None of them was changed.
38. **Nothing was decided and nothing was merged.** PR #2 was merged at `68906bd` before this pass; the six
    decisions in `docs/decisions-before-release.md` all still wait.

Verification performed by the pass, on the sources exactly as committed: `npx tsc --noEmit` clean;
**917 unit tests / 37 files**; `npm run build` compiled. **Not run:** `npm run test:e2e` — this sandbox has no
Chrome/Chromium/Edge and cannot reach the host the harness downloads `face_landmarker.task` from; the new
browser case compiles and is listed by `vitest list`. **Not done:** any manual browser check, a real phone,
`npm run exp:visibility`, `npm run eval:muct` (still not permitted — the dataset's terms remain unresolved).

## 7. Known limitations and open risks

**One list for everything about saving** — autosave, recovery, two tabs, what is and is not protected:
[`saving-limits.md`](../saving-limits.md). The entries on those subjects further down are kept, and that list is the
complete one.

- **Two former settings were removed from Settings UI and `AppSettings` without adding new behaviour:**
  `analysis.showConfidence` (nothing in the analysis screens reads it; per-analysis `Analysis.settings.showConfidence`
  stays in the stored record schema for compatibility) and `privacy.storeImages` (photographs are always stored).
  Older settings blobs and backups carrying either key are tolerated and drop the dead keys on merge
  (`tests/settings-migration.test.ts`). Implementing confidence display or an image-storage policy remains an open
  product decision.
- **The eighth pass was not clicked through.** No Chromium is available in this environment, so `e2e/` (121 cases)
  could not run and nothing in this pass was confirmed by a person using it. What *is* held: `tsc`, 976 unit tests
  (23 for photograph management and its rules, 14 for the palette's contrast), a production build,
  and all 17 routes served by `next dev` without a runtime error. **Unverified by eye:** the replacement flow
  (file picker → dialog → undo) on a real screen, the type scale at each breakpoint, focus trapping with a screen
  reader, and the `sessionStorage` cleanup across a real reload.
- **A photograph change is a single write, not a transaction.** Clearing a view's landmarks and writing the record
  happen in this tab, and the record is written by the existing queue: a crash between the two leaves the change in
  the journal like any other edit, and the blob the undo would have restored is taken back at the next start. No new
  class of loss, but not atomic either.

- **The head angles the app shows are rough, and now measured — on one rendered head.** The stored yaw reads 17 %
  to 26 % too little; the warning for a turned head therefore starts at a true turn of 14° to 16°, not 12°. The
  stored roll is the tilt of the line through the pupils: right within 1.3° on a head that is not turned; on a head
  turned by 40° that also carries 10° of pitch that line is tilted by 8° to 10° in the picture and the app stores 9°
  to 12° as roll, though no roll was applied. The yaw used when
  a landmark set has no stored pose (one placed by hand) reads −11.7° on the frontal render and is off by a median
  of 12° to 17°; the scan's eyes are closed, and how that formula does on open eyes is not measured. Pitch has no
  absolute reference in the harness. `docs/research/pose-calibration.md`. Nothing in the app was changed for it.
- **Settings, scoring profiles and FaceGPT conversations are not protected against a second tab.** The tab that
  writes last wins and nobody is told; settings are written whole, so a tab that changes one setting puts the others
  back to what it remembered. `saving-limits.md`, L10; held as it is by `tests/save-scope.test.ts`.
- **What is stored can be evicted by the browser.** The app does not ask for persistent storage; the only copy
  outside the browser is an export a person makes. `saving-limits.md`, L6. Which browsers evict when: not examined.
- **A phone lying on its side has not been tested.** One emulated look (2026-11-26, Chromium, four landscape sizes
  from 568 × 320 to 932 × 430): every view fits the width; in the editor the face is smaller than on the same phone
  upright (71 to 90 px from the bridge of the nose to the chin, against 91 to 113 px), so nothing can be done before
  zooming in; the hint line, the photograph and the bar with the zoom buttons do not fit on the screen together; to
  scroll the page the finger has to start on the top bar or on a strip of 24 to 73 px. With the on-screen keyboard
  up nothing was looked at. `phone-test-checklist.md`, section H.
- **An export contains what is stored, and says so when that is less than what is on screen.** Since the seventh
  pass, "Export everything" writes pending changes first and warns about the analyses whose newest change could
  not be written (a failed write, or a conflict with another tab). A conflict is never written by the export:
  which version wins is the person's to choose.
- **A landmark's name can only be confirmed with the button.** In the dialog of "Add point" the Enter key does
  nothing — on a phone the button may be under the keyboard. Not verified on a device; not changed.
- **`LandmarkDef.hiddenInProfile` is declared and set nowhere**, on purpose until visibility is decided
  (`audit.md`, sixth follow-up).
- **There is no linter, and `npm run lint` does not run.** The script is `next lint`; the repository has no ESLint
  configuration and ESLint is not installed, so the command stops at a set-up question (exit 1), and the build skips
  linting (`eslint.ignoreDuringBuilds` in `next.config.mjs`). It has been so since before this branch. The static
  check that exists is `tsc --noEmit`. Noticed 2026-11-26 while checking that every script has instructions; not
  changed — a linter means new dependencies and a rule set to agree on.

- **Accuracy is measured on one dataset, and it is a studio dataset.** Everything in `docs/research/real-photo-evaluation.md`
  §4 under "not measured" is still unknown: head turns beyond about 21° and profiles, real occlusion, photographs
  taken with a phone or outdoors, differences by age or skin tone, 11 of the 45 detectable landmarks, and the share
  of the error that is disagreement between annotators. The plan for each is §6 of that document; none of the
  datasets it names could be reached from the development sandbox.
- **Whether the project may use that dataset is unresolved.** MUCT is "freely available for academic use"; FaceLab
  is not an academic work. Until the authors or the owner settle it, `npm run eval:muct` is not run, nothing is
  tuned against its figures, and they are not quoted to users (`docs/research/real-photo-evaluation.md` §1).
- **Phones are emulated.** The phone suite is Chromium with a phone's viewport and touch events through the
  debugger: no real device, no Safari, no on-screen keyboard, no landscape, no browser bars that come and go. Widths
  320 to 430 px; wider screens only checked for fitting. The checklist for a real device is written and has not been
  run (`phone-test-checklist.md`).
- **A point hidden by the head is still reported as detected** — now measured on real faces: 1420 of 1420 at about
  11° and 21° of yaw. Nothing in the app marks such a point.
- **The journal's limit is the browser's.** A change is in `localStorage` before the edit handler returns; whether
  it is on disk is the browser's business. A browser crash or power loss in that moment can lose it. A snapshot
  taken in the last moments before a page died is not restored (the state it was taken of is), and a photograph
  whose import was in progress is not either.
- **Telling a live tab from a dead one rests on Web Locks.** Where the API is missing, start-up waits up to 2.5 s
  for a sign of life from the other tab; a living tab whose store keeps failing is then still announced as
  "restored". Chromium only, like everything else about two tabs.

- **MediaPipe is pinned to 0.10.35 because 1.x reports usage metrics to Google.** With the pin the suite sees no
  request to a foreign host during import and detection, for 80 s with a detector loaded, or on leaving the page.
  That covers the paths exercised, not every path of a closed binary; `third-party.e2e.ts` has to be run after every
  dependency change. An upgrade past 0.10.35 needs the benchmark again (`docs/research/mediapipe-benchmark.md`).
- **The delegate changes the landmarks.** The same image gives positions up to 8.9 px apart for yaw ≤ 45° (1024 px
  renders) on the CPU and the software-GPU delegate, 19 px at 60°. FaceLab therefore uses the CPU unless somebody
  chose the GPU, and records the delegate with the landmarks — but an analysis detected on a GPU and one detected on
  the CPU are still not the same measurement, and nothing re-detects old sets. Unexamined on real GPUs.
- **Detection is unreliable away from the frontal view.** Hidden far-side points are written as `detected` with normal
  confidence from about 10° of yaw; the measured yaw under-reads (by 17 % to 26 % on the scan, first entry of this
  section); a true profile is not detected — on the scan the face is lost after −58° and +63° — so the side view is
  manual. The symmetry read-out of a 40° render is 12.79 % for a head that reads 0.24 % frontally.
- **There is no reliable way yet to tell a hidden landmark from a seen one.** MediaPipe gives no visibility. The
  proposed test on its mesh was measured on the scan (2026-11-22): it would stop most hidden points — today all of
  them pass as detected — but lets 2 % to 11 % of the hidden landmark readings through and withholds 4 % to 7 % of
  the visible ones; with the pose table next to it, 3 to 12 hidden readings still pass. Around the far eye the
  detector draws the face as if it were seen. Nothing of this is built; what to do with the result is undecided
  (`docs/design/landmark-visibility.md`, question 6). One scan, no photograph.
- **Every browser test uses renders of one 3D head scan** (bald, eyes closed): irises, eye aperture and hairline are
  not exercised by the suite at all. What is known about photographs is the one MUCT run (first entry of this
  section) and nothing else.
- **Browser checks are repeatable, not automatic.** `npm run test:e2e` exists; nothing runs it for you (no CI). It is
  Chromium with software WebGL: no real GPU failure, no real-hardware timing, emulated touch only, no other engine.
  It covers placing, dragging, deleting, undo, the guided queue and — at phone widths — a two-point measurement;
  not the loupe, the snapping indicator, guides or keyboard nudging.
- **A score from part of the model is labelled, not corrected.** Under `renormalize` fewer inputs can mean a higher
  score: the front-only fixture scores 9.35 / 10 from 55 % of the model, 8.07 with the profile added. Engine 0.5.2
  says "partial" and what is missing; the number is what it was. The threshold (80 %) is a round figure, and with the
  built-in profiles a score stays partial until most features are rated. **It also misleads**: a front-only analysis
  with every feature rated reads 80.5 % and loses the label with no side photograph at all; 96 and 97 of 123 inputs
  both print "80%", one of them "partial" (`docs/design/scoring-decisions.md` §4, with a replacement proposed).
- **"Low confidence: 0 — all values well-supported" is always shown.** The mark is reliability under 0.55; the
  lowest value the detector's confidence table allows is 0.5875. And **a three-quarter photograph beside a frontal
  one adds nothing to a score** — no page says so. Both found in the fifth pass; neither changed.
- **Scoring rules that need a decision**: whether `penalize` penalises a missing photograph — today a region does
  and a pillar does not, and a profile without regions never does (D2); an adjusted landmark keeps the detector's
  confidence, which is a constant from a table (D5) — both with variants and numbers in
  `docs/design/scoring-decisions.md`; custom metrics never enter the score (D3-B); nothing is `estimated` or
  `out-of-range` (D4, needs the visibility work) — `docs/design/scoring-semantics.md`.
- **Coverage is not comparable across engine versions.** A snapshot made before 0.5.2 keeps a figure counted
  differently (it reads higher). Such figures are marked "older count" and left out of the dashboard's mean; nothing
  recomputes them. Scores are comparable.
- **The first automatic snapshot of a new analysis is empty.** It is taken at the first save once a landmark set
  exists, which is before detection has delivered a point: no score, 0 % coverage, and the next automatic one is ten
  minutes away. Consequences beyond the empty row in History: a new analysis has no score on the dashboard for at
  least ten minutes (the cards read the newest stored snapshot), and what the detector returned is never recorded.
  Reproduced by `tests/first-snapshot.test.ts`; variants in `docs/design/first-snapshot.md`. Not changed.
- **Two tabs on the same analysis are detected, not merged.** The second save is refused, both versions are kept and
  the tab asks which to keep. Limits: Chromium only; without `BroadcastChannel` a tab finds out at its next write or
  when it becomes visible again; a tab still running a build from before 2026-11-17 writes unconditionally; following
  another tab's version clears the editor's undo steps. (A crashed or killed tab no longer loses the quiet period of
  the save queue: since 2026-11-22 the change is journaled when it is made. What can still be lost is in
  `saving-limits.md`, group A.)
- **Detect keeps a person's points, with one limit:** a landmark cannot be placed exactly on top of another one's
  marker (the click selects the marker). A landmark a person removed stays removed through Detect (since the fourth
  pass) until it is placed, put back, or allowed to be detected again.
- The model file `public/models/face_landmarker.task` is not vendored (404 in a fresh checkout), so detection needs
  the download from the README or the CDN fallback — which could not be observed succeeding from the sandbox.
- The role of an imported photograph is not inferred from the picture.
- **Single-owner only.** `ownerId`/`visibility` are written but nothing enforces access; no share file, no merge,
  no conflict handling, no image namespace. Those are decisions still to be made with the product owner.
- Pixel units only; no absolute calibration; overlay density is not tuned for small faces.
- No mirror-pair editing. Zoom is wheel, buttons, or two fingers on a touch screen; pan is pointer drag. Landmark
  search exists in the Landmarks panel; `F`/the crosshair button centre the selected point.
- No DOM test environment in the unit suite: components are rendered to a string, and editor maths is covered by
  pure-function tests (viewport, snapping, centring, measurement invariance). Pointer input is exercised only by the
  browser suite, with a mouse and with an emulated finger, in Chromium. Treat "feels right" as untested until a
  human says so.
- Import defaults to *keep mine*; a user restoring their own backup must choose *Replace* explicitly.
- Editor preferences (tool/layer/zoom) are not persisted between visits.
- AI calls are unverified (no keys in this environment); streaming and citations are missing.
- No retry/rollback UI for a partially failed import (the summary explains what was skipped).

## 8. Current priorities

Finish the core product properly, one module at a time; UX is part of each task, not a later phase. Everything in this
list is still inside "the instrument" — no new modules.

**State after the eighth pass:** the audit list behind this iteration is closed — every setting that wrote an
unread value is wired or gone, photographs of an existing analysis can be managed, text meets AA, one type scale and
one page frame, focus stays in modals, a phone can switch analyses, destructive actions ask first and a save reports
its outcome, and the command palette performs actions. What is left below is the owner's decisions, plus the visual
review the environment could not do (§7).

1. **Owner decisions** (nothing below proceeds without them). All six on one page, with what each answer does and
   what stays while there is none: `docs/decisions-before-release.md`. Each has a paper with variants, numbers where
   they apply, a recommendation and its reason:
   - **D2** — what `penalize` does about a missing photograph: exempt everywhere, penalise everywhere, or per
     profile (`docs/design/scoring-decisions.md` §2);
   - **D5** — the confidence of a corrected landmark: keep, 1, at least 0.92, the person says, or trust separated
     from confidence (same document, §3). "1" is no longer recommended;
   - **the "partial" label** — replace the 80 % threshold by counted inputs and what is missing, optionally with
     the two ends the score could reach (same document, §4); and what to do with the "low confidence" line;
   - **the first automatic snapshot** — four variants (`docs/design/first-snapshot.md`);
   - **visibility** — whether the direction "the person decides, the app only suggests where to look" replaces the
     automatic states of the earlier design (`docs/design/landmark-visibility-sources.md` §4); the six questions at
     the end of `docs/design/landmark-visibility.md` stand behind it;
   - **MUCT** — ask the authors, or decide with legal advice, whether this project's use is covered; and whether
     COFW may be obtained given what CC-BY 4.0 does and does not cover (`docs/research/real-photo-evaluation.md` §1, §6).
2. **Real photographs — what one studio dataset could not say.** In the order of
   `docs/research/real-photo-evaluation.md` §6: COFW for real occlusion (CC-BY 4.0; needs the owner's agreement and a
   machine that reaches CaltechDATA), Menpo 2D / MERL-RAV for large turns and visibility (research-only terms; the
   owner has to request them), WFLW or 300-W for in-the-wild quality (terms to be clarified), and an annotation of
   FaceLab's own for the landmarks no dataset has — the only route that depends on nobody else's terms. Also open
   from the MUCT run: whether the constant offset of the inner brow ends, alare and subalare is a difference of
   definition or a wrong mesh vertex (to be looked at on the project's own photographs, not on MUCT).
3. **View-aware detection**, in the order of the design's plan: experiment in the harness — **both halves are done**:
   the mesh test, with a negative answer (2026-11-22), and the pose calibration (2026-11-26: the readings measured, a
   table fitted and tested, none adopted — it does not carry to a turn with pitch or roll) → pure pose and
   visibility functions (wait for the decision on the direction; question 6 of the design) → states shown in the
   editor → near/far side → metric pose ranges (the step that moves scores).
4. **Scoring semantics**, the rest of that design: step 1 and 2 of its plan are done (engine 0.5.2); what is left are
   the rules that move numbers, each with its own decision.
5. **Mirror-pair editing**, placement guidance, visual explanation of geometry — unchanged from before, after 1–4.
6. **Only then** consider sharing/accounts boundaries (still not implementation without an explicit decision).

## 9. Exact next task

**Collect the decisions listed in §8.1.** The papers are written; what each decision unlocks:

| Decision | Then |
| --- | --- |
| D2, D5 | engine 0.6.0 with a golden record of its own beside `tests/golden/scores-0.5.1.json`; the figures of `tests/scoring-decisions.test.ts` become the expected values of the new engine for the variant chosen |
| the "partial" label | a display change in `describeCoverage` and the pages that read it; `ScoreReport.partial` stays in the type for stored reports |
| the first snapshot | the rule in `considerAutoSnapshot` and the tests listed in `docs/design/first-snapshot.md` §6, which name the "today" tests they replace |
| COFW | `e2e/datasets/cofw.ts` beside `muct.ts`, on a machine that reaches CaltechDATA; steps in `docs/design/landmark-visibility-sources.md` §3.4 |

What the eighth pass leaves open, in the order it would be worth doing:

1. **Look at it.** The pass changed colour, type and spacing across every screen and could not be seen on a screen.
   A run of `npm run dev` through the 17 routes in both themes, with a photograph added, replaced and undone, is the
   cheapest way to find what a measurement cannot (`docs/archive/development-log.md`, eighth pass, "What was verified").
2. *A real phone* — the owner's, with `docs/phone-test-checklist.md`. Everything about phones was verified in an
   emulator, upright. The steps nobody has any evidence about are named at the end of the checklist; the whole of
   its section H (the phone on its side) is among them.
2. *Nothing else that is known.* The pose calibration, which stood here, is done (`docs/research/pose-calibration.md`). Do
   **not** go on from it to `src/domain/landmarks/pose.ts` or `visibility.ts`: that is decision 5.

Smaller things found on 2026-11-26 that are not decisions about scoring and still change what a user sees or how
data is written, so they wait as well: settings, profiles and conversations under two tabs
(`saving-limits.md`, L10 — sized there), asking the browser for persistent storage (L6), Enter in the landmark-name
dialog, the editor's layout on a phone lying on its side. And one that a user never sees: there is no linter
(`npm run lint` stops at a set-up question); adding one means dependencies and a rule set.

Do not change scoring maths, the dependency or the landmark model without the corresponding answer. A change that
makes `tests/score-golden.test.ts` fail is either a defect or a scoring rule; a rule is the owner's to decide. Do not
start sharing/auth/cloud work.

## 10. Running and verifying

```bash
npm install            # postinstall syncs MediaPipe WASM into public/mediapipe
npm run typecheck      # must be clean
npm test               # 917 tests / 37 files at the time of writing; needs no browser
npm run test:e2e       # builds, then 203 browser tests on synthetic images (about 13 minutes); see e2e/README.md
npm run eval:muct      # NOT FOR NOW — the dataset's terms for this project are unresolved (docs/research/real-photo-evaluation.md §1)
npm run test:photos    # FACELAB_REAL_PHOTOS=/folder — reference landmarks on your photographs; skipped without it
npm run bench:mediapipe  # compares MediaPipe builds (about 12 minutes); results: docs/research/mediapipe-benchmark.md
npm run exp:visibility   # two experiments on the scan (about 4½ minutes): mesh visibility — docs/research/mesh-visibility-experiment.md;
                         # pose calibration — docs/research/pose-calibration.md. One alone: append `-- e2e/visibility/<name>.exp.ts`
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
self-test), placing and dragging with undo / redo, survival of an edit across reload, two tabs — on rendered images,
with a mouse, never on a real photograph.

1. Open an analysis with a real photograph; press **Detect**; then *Detector diagnostics → Test pipeline* and copy the
   report. Expected: either landmarks appear, or a typed message naming the stage.
2. Drag a landmark: the loupe should follow it, values in the Measurements panel should update live, and releasing
   should create exactly one undo step.
3. Zoom with the wheel over a landmark: the geometry under the cursor must stay under the cursor; the point markers
   and labels must not grow. Double-click resets.
4. Hold a drag near the symmetry axis: a dashed line plus "snapped · symmetry axis" appears; hold Alt and confirm it
   disappears and the point moves freely.
5. Select a landmark and press **F** (or the crosshair in the landmark card): the view should centre on it.
6. Pan by dragging the background; try to lose the image (it should be bounded). **On a real phone** (never done —
   the suite emulates one): the whole of `docs/phone-test-checklist.md`.
7. Duplicate an analysis, then delete the original: the copy's photograph must still render.
8. Export a backup, delete all local data, import it with *Replace*: settings, analyses and images should return.
9. Import a second backup containing a colliding id with *Keep mine*: nothing existing may change.
- Clipboard cannot be verified headlessly; the fallback dialog is the guarantee.
- Keep docs in sync: this file (state/next task), `docs/archive/development-log.md` (what was verified vs not),
  `docs/archive/roadmap-2026-11.md` (status markers), `docs/archive/audit.md` (status table + post-audit notes), `PROJECT_GUIDELINES.md` (rules).
- Commit on the branch the session was given (now `arena/893f138f-psl-rating`) with a message saying what changed
  **and what was verified**. Push to that branch only.
