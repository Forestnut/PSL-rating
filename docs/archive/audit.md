> **Archived 2026-12-02.** This document records the first development passes (November 2026) and is kept for
> history. It is no longer maintained; the current direction is [`docs/roadmap.md`](../roadmap.md) and the map of all
> documents is [`docs/README.md`](../README.md).

# FaceLab product & codebase audit

Date: 2026-11-08 · Branch `arena/3fc77b43-psl-rating` · Engine 0.5.0 · 91 metrics · 51 landmarks · 123 tests

Latest notes: **2026-11-11** (engine 0.5.1, 263 tests) at the end of this file — scoring gaps, the detection runtime,
landmarks in non-frontal views, and a privacy finding that needs a decision — followed by what each later pass did
about them, one section per pass, the newest last: the second and third (2026-11-11 … 22, engine 0.5.2), the fourth
and fifth (2026-11-22), the sixth (**2026-11-26**, 891 unit and 202 browser tests) and the seventh (2026-11-26,
917 unit tests, 203 browser tests of which the new one was not run in its sandbox; engine still 0.5.2).

This audit judges **what a user can actually do**, not how many files or metrics exist. Every claim below
was checked against the source in this repository. The reference product (FaceIQ Labs) was used only for
the *shape* of the analytical experience; it is behind Google auth, so no layouts were copied.

Status vocabulary:

| Label | Meaning |
| --- | --- |
| **Solid** | Complete, deterministic, tested, no known functional holes. |
| **Basic** | Works end to end, but shallow: few affordances, limited depth per screen. |
| **Partial** | Some paths work, others are stubs, not wired, or view-only. |
| **UI only** | Rendered interface without real behaviour. |
| **Unreliable** | Implemented but not verifiable here, or fragile under realistic input. |
| **Missing** | No implementation. |

---

## 1. Module status

### 1.1 Facial Analysis (analysis workspace / overview)

**Basic–Solid.** The workspace is real: import → detection or manual placement → computation → pillars,
coverage, provenance mix, strongest/weakest metrics, snapshot trend, report export. Calculation is pure
(`domain/analysis/compute.ts`) and covered by tests.

Gaps: the overview is a stack of stat panels; the analysed photograph appears only as a thumbnail. There is
no single "instrument" view that puts the face and its geometry side by side. Trend is limited to this
analysis's own snapshots.

### 1.2 Landmark Editor

**Basic** — this is the weakest module relative to its importance. It does a lot of structural work well:

- MediaPipe detection with typed failure and a manual fallback that is genuinely first class.
- Click-to-place, guided placement of missing core landmarks, custom landmarks with names.
- Drag with a single committed undo step, 50-step undo/redo, arrow-key nudge (1 px / 10 px with Shift).
- Zoom (0.5–4×), pan (Shift/Alt/middle drag), 90° display rotation, group visibility, label toggle.
- Dependency highlighting: selecting a landmark highlights its mirror partner.
- Eight measurement tools (distance, angle, ratio, line, parallel, perpendicular, midpoint, symmetry)
  evaluated live, plus presets.
- Three side panels: landmarks, measurements, quality.

What is missing is exactly what makes the screen feel like an instrument:

- **Measurement values are never drawn on the image.** Angle/distance constructions render as bare dashed
  lines (`editor/page.tsx` builds segments only). You must look in the side panel to read a number.
- **No angle arcs** for manual measurements, and only 2 of 91 metric overlays emit an arc at all.
- **`OverlayPrimitive.label` is ignored by the renderer** for points, segments, lines and arcs. The type
  supports labels; 21 metric overlays use them; none are visible.
- **No structural guides**: no facial thirds, fifths, midline/symmetry axis, interpupillary line, Frankfurt
  horizontal, facial plane or mandibular plane.
- **No loupe / precision aid**, no snap-to-axis, no mirror editing, no wheel or pinch zoom, no fit-to-face.
- **No metric focus**: you cannot inspect a metric's construction while moving landmarks.
- Landmark catalogue descriptions exist in the domain but are not surfaced while placing (only a 110-char
  truncated snippet in the guided-placement bar).
- Drag is single-point only; multi-select, box-select and point locking are absent.

### 1.3 Geometry & measurements

**Solid core, Basic surface.** The domain is the strongest part of the codebase: pixel-space landmarks,
image-axis-independent proportions, Frankfurt-relative profile angles, scale-free ratios, guarded division,
degenerate-input handling, evidence tags on every band.

Surface gaps: measurements are not annotated on the image, not exportable on their own, and there is no
absolute scale calibration (px values are meaningless across photos). No uncertainty propagation.

### 1.4 Harmony

**Basic.** Front/side segmentation, filters (flagged / low-confidence / missing), sorting, summary strip,
per-view "furthest from reference" lists, symmetry section with an honest caveat.

Missing: no image in the main flow (no overlay per row), no thirds/fifths visual, no reference band drawn
next to the value, no ability to jump from a metric row to the geometry that produced it.

### 1.5 Angularity

**Basic–Solid for what it does.** Four curated key metrics with an overlay preview, pillar card, range bars
and a "geometry under inspection" panel. This is the only analysis page that shows the construction
over the photograph.

Limits: four metrics only, the preview is a static 320 px image with no zoom or landmark highlighting, and
the overlay labels mentioned above are invisible.

### 1.6 Dimorphism

**Basic.** Sex-typical reference switch rewrites reference bands live, scores re-compute, traits sorted,
evidence badges, honest overlap caveat. No spatial visualisation of "trait position", no overlay, no
distribution/variability display.

### 1.7 Features

**Partial.** Manual 0–10 ratings with provenance; batched AI assessment with per-feature confidence,
rationale, JSON validation, consent gate, supersedes tracking. A user can complete the manual path with no
model configured.

Missing: per-feature reference anchors (what a 3 vs a 7 looks like), image crop per feature, history of
re-ratings, explanation of how feature ratings enter the score beyond weights.

### 1.8 PSL Scoring

**Solid.** Profile-driven: curves, sigma, aggregation, category/pillar/region weights, reliability trust,
missing-data policy (renormalise or penalise), coverage, provenance mix, manual overrides at metric, pillar
and region level, layer blend. The breakdown is inspectable step by step.

Gaps: no "what would change this score" sensitivity analysis, no inline weight editing (that lives in
Profiles), no score-difference explanation between snapshots.

### 1.9 AI integration

**Solid technically, Unreliable empirically.** Server-side key vault (env or `0600` file, never in the
browser), six providers including local Ollama and an OpenAI-compatible endpoint, per-task routing,
consent gate for image uploads, structured feature-rating contract with 422 + truncated raw on invalid
output, explicit offline demo that says no model was called.

Not verified in this environment: live hosted-provider calls (no keys, no egress to those hosts). No
streaming, no retry/backoff, no token accounting.

### 1.10 FaceGPT

**Basic–Solid.** Grounded chat over a deterministic context (pillars, values, reliability, provenance,
features, missing inputs, limitations), payload inspector, saved prompts, deep link `?q=` prefill.

Missing: conversation branching, citations back to specific metrics (the grounding is one blob), streaming,
follow-up actions that open the relevant screen.

### 1.11 Compare

**Basic–Solid.** Two states (current/snapshot), value and score deltas, only-changes filter, side-by-side
images, per-pillar deltas. Deterministic and useful.

Missing: draggable swipe comparison, overlay-difference view, state preview thumbnails, comparison of more
than two states, export of a comparison.

### 1.12 History

**Basic–Solid.** Timeline of snapshots, trend chart of pillar scores, export per snapshot, rename/delete.

Missing: cross-analysis aggregation, filtering by date, diff between arbitrary snapshots, per-metric trend.

### 1.13 Profiles

**Basic–Solid.** Built-in profiles, duplicate, edit weights/curves/aggregation/categories/layers/trust,
validation of sums, per-metric weights.

Missing: live "apply to current analysis" preview while editing, single-profile import/export, explanation
of what a weight change does to existing scores.

### 1.14 Settings

**Solid for breadth.** Providers and keys, model catalogue, per-task routing, detection configuration,
privacy/retention, analysis defaults, interface density, data export/import/wipe, about/version.

Gaps: no interaction to verify a *vision* call end to end (only model listing/probe), no key rotation flow,
no diagnostics bundle download.

---

## 2. Cross-cutting findings

1. **The rendering layer is the bottleneck for perceived quality.** The domain can describe points, segments,
   lines, arcs and labels; the renderer draws only the geometry and silently drops every label. There is no
   arrowhead, no arc value, no leader line, no collision handling.
2. **Values and geometry are separated.** Measurements are computed twice: once for the side panel, once for
   the canvas (and the canvas loses the value). The metric overlay path in `OverlayPreview` has the same
   problem.
3. **No guides.** Every canonical construction (thirds, fifths, midline, Frankfurt horizontal, planes) is
   implemented *inside* individual metrics and never exposed as a reusable layer, so the user can only see
   one metric's version at a time.
4. **Editor state is ephemeral.** Undo history, hidden groups, label toggle, zoom and selected tool reset on
   navigation; only landmark data is persisted.
5. **Interaction is under-tested.** 123 tests cover geometry, metrics, scoring, DSL, AI contracts and SSR
   rendering, but **zero** tests exercise pointer interactions, undo, or measurement creation. There is no
   headless browser in this sandbox, and that limitation is documented rather than hidden.
6. **No schema migration.** IndexedDB opens at a fixed version; a future settings/analysis shape change has
   no migration path (`docs/archive/development-log.md` records this as known).
7. **Performance is fine at current size** but `computeAnalysis` re-runs on every store write; there is no
   incremental cache keyed by a landmark-set fingerprint.
8. **Absolute scale is missing.** All distances are pixels; the UI is honest about this, but proportions are
   the only cross-photograph-comparable quantities.

---

## 3. Prioritised improvement opportunities

Ordered by functional impact × architectural leverage. Effort is relative, not calendar time.

| # | Improvement | Why it matters | Effort | Modules touched |
| --- | --- | --- | --- | --- |
| 1 | **Geometry instrument layer**: canvas labels + arcs + arrowheads, structural guides (thirds, fifths, midline, eye line, Frankfurt/planes), live measurement annotations | Turns the editor from a dot-placer into an instrument; one renderer upgrade benefits every screen; reuses existing resolver and overlay model | M | editor, renderer, analysis pages, report |
| 2 | **Precision tools**: magnifier loupe, snap to symmetry axis / verticals / neighbours, mirror-pair editing, wheel & pinch zoom, fit-to-face | Landmark accuracy is the root cause of every bad number; small pixel errors move scores | M | editor |
| 3 | **Metric focus in the editor**: pick any of the 91 metrics, see its construction overlaid while dragging, with the live value and reliability | Closes the loop between "score" and "geometry"; makes 91 metrics actually inspectable | M | editor, domain overlay |
| 4 | **Absolute calibration**: two-point scale bar or known interpupillary distance → px/mm stored on the image, mm shown alongside px | Makes distances meaningful across photographs; prerequisite for any physical measurement claim | S–M | new page/flow, domain, export |
| 5 | **Uncertainty & sensitivity**: perturb each landmark ±δ px, recompute, show score intervals and per-metric sensitivity | Honest about precision; distinguishes "3 points off" from noise | M | domain compute, metric detail, report |
| 6 | **Landmark reference UX**: searchable catalogue, placement guidance with region crops, confidence editing, "why this point" text | Reduces placement error at the source; surfaces knowledge that already exists in the domain | S–M | editor, catalog |
| 7 | **Feature anchors**: per-feature low/mid/high reference descriptions, cropped image view, rating history | Manual ratings are only as good as the anchor definitions | S | features page, catalog |
| 8 | **Compare depth**: draggable swipe, overlay difference, state thumbnails, 3-way compare, comparison export | Progress tracking is a core loop of the product | M | compare |
| 9 | **Per-metric trends**: chart any metric across snapshots, not just pillars | Makes the history module answer real questions | S–M | history, charts |
| 10 | **Profile live preview**: apply-on-current-analysis while editing weights, with before/after | Profiles are powerful but opaque | M | profiles, scoring |
| 11 | **AI depth**: streaming, per-metric batch interpretations, grounded citations that deep-link to screens | Better use of an already-solid transport layer | M | ai, facegpt |
| 12 | **Interaction test harness**: headless browser tests for drag → undo → measure → persist | Protects the editor from regressions; currently untested surface | M | tests, CI |
| 13 | **IndexedDB migration runner** + export versioning | Long-term data safety | S | lib/db |
| 14 | **Incremental computation** keyed by a landmark fingerprint | Keeps the instrument responsive as overlays multiply | S–M | domain compute, hooks |
| 15 | **Visual refinement pass**: overlay typography, motion, focus states, print layout | Perceived quality once the functional core is deep | M | design system |

**Decision:** #1 is the highest-value coherent feature and the prerequisite for #3, #8 and #15. It is
implemented in this pass (see `docs/archive/development-log.md` and `docs/archive/roadmap-2026-11.md` Phase 1). #2 and #3 are the
next natural steps and are sequenced directly after it.

---

## Post-audit changes (2026-11-08, later the same day)

Resolved while stabilising the geometry module; statuses above are otherwise unchanged.

- **Clipboard** — `lib/clipboard.ts` + `components/ui/CopyButton.tsx`. The two direct
  `navigator.clipboard.writeText` call sites (library landmark ids, metric formula) now go through a fallback
  chain and a manual-copy dialog. The `NotAllowedError` can no longer surface as an unhandled rejection. The
  library screen therefore moves from "Basic" to "Basic (no known broken affordance)".
- **Detection** — `lib/detection.ts` rewritten around typed failures and diagnostics: canvas input at ≤1024 px,
  serialised calls, GPU→CPU retry at inference time, model URL probing, bitmap cleanup on every path, and a
  copyable environment report. The editor no longer leaks the decoded bitmap on failure, and the Quality tab
  gains a "Detector diagnostics" runner (WASM, SIMD, WebGL2, asset reachability). Browser verification is still
  outstanding, so the module remains "hardened but unverified here".
- **Landmark editor** — wheel zoom anchored at the cursor, drag-to-pan from empty canvas with a click threshold,
  double-click reset, guide/value annotation toggle, live measurement values in the side panel during a drag,
  a contextual instruction chip over the canvas, landmark tooltips, and a single-chip reference-line label
  (previously two labels overlapped). Still missing: loupe, snapping, mirror editing, pinch zoom, landmark search.
- **Roadmap** — Phase 1 gains the annotation toggle; Phase 2 records the delivered zoom/pan work and keeps the
  precision tools as the next task.

---

## Post-audit changes (2026-11-08, persistence & reliability pass)

- **Persistence** moved from a single `lib/db.ts` into `lib/persistence/` (contracts, IndexedDB adapter, pure
  migrations, facade). Schema v2 adds `ownerId`/`visibility`/`schemaVersion` to analyses, scoped settings records, a
  `by-owner` index and a `meta` store that records the migration. Old databases are migrated in place; unreadable rows
  are preserved and reported rather than aborting the upgrade. The portable backup is now self-describing (v2) and
  still imports v1 files. Audit status for "Data & persistence" moves from *Basic* to *Solid*; multi-owner semantics
  remain unimplemented by design.
- **Detection** gained an in-app pipeline self-test (real inference on a generated image), a load timeout, typed
  timeout/model errors and probe statuses that distinguish `missing` from `blocked` (reachable but not CORS-readable).
  The editor now separates "no face", "detection unavailable" and "detection failed" instead of one alarming message.
  Still unverified in a real browser from this environment.
- **Editor** now keeps landmark markers and labels at constant screen size while zooming, bounds panning so the image
  cannot be lost, and resets the viewport when the photograph changes. Measurement tools moved out of the top toolbar
  into the Measurements panel, with a single "Measure" affordance on the canvas.
- **Remaining UX debt** (not addressed here): editor preferences are not persisted, guide labels can still collide on
  small faces, and the analysis pages beyond the editor still favour tables over visual explanation.

---

## Post-audit notes (2026-11-08, iteration 3 — data integrity + editor precision)

Verified defects, each reproduced by a test before the fix where a browser was not required.

1. **Duplicated analyses shared their image blobs.** `createAnalysis({ fromId })` and `duplicateAnalysis` cloned the
   record but not the stored blobs, so deleting either analysis cascade-deleted the other's photograph. *Fix:* blobs
   are copied with new ids on duplication, and deletion now removes a blob only when no remaining analysis references
   it (`persistence` tests cover both).
2. **Import silently overwrote colliding records.** `importAll` used `put` unconditionally, so restoring a friend's
   backup (or an older backup) could replace a newer analysis and its image. *Fix:* an explicit policy — `skip`
   (default), `replace`, `copy` (new ids for the analysis, its blobs and any chat references) — chosen in a dialog that
   lists what the file contains. Conflicts are counted and reported.
3. **Import was not atomic in the intended sense.** Image base64 was decoded *inside* the write transaction and a
   failure surfaced only as a partial write attempt. *Fix:* the whole payload is migrated, validated and decoded before
   the transaction opens; the write is a single transaction (no non-IDB awaits inside) and aborts with an explicit
   "rolled back, nothing was changed" error. A test forces a `DataCloneError` to prove the rollback.
4. **Export dropped unreadable analyses without telling anyone.** *Fix:* `skipped` in the export manifest, surfaced in
   the UI. A corrupt image payload is reported per record rather than aborting the file.
5. **Settings never travelled in a backup, while an unused settings store did.** *Fix:* the app settings blob is
   snapshotted into the backup (`settingsToRecords`) and restored only by a `replace` import; the IndexedDB `settings`
   store is documented as the home for scoped user preferences.
6. **Pupil landmarks were silently dropped on 468-vertex meshes.** The iris-fallback branch was unreachable because
   the vertex lookup returned `null` first. *Fix:* the mapping is now a pure two-pass function
   (`mapMeshToLandmarks`), tested for iris/no-iris meshes and for meshes that do not contain a vertex at all.
7. **A model URL serving an HTML page with status 200 looked healthy.** *Fix:* probes return HTTP status and content
   type; diagnostics fails an HTML response and shows the status code.
8. **Editor interaction gaps:** no loupe, no snapping, no way to jump to a landmark, touch drags scrolled the page,
   markers grew with zoom. *Fix:* 4× loupe, snapping with an explicit indicator and Alt override, `F`/crosshair
   centring, `touch-action: none`, and marker sizes divided by the zoom (the latter shipped in iteration 2).

Still open (deliberately): mirror-pair editing, pinch zoom, placement guidance, label de-collision on small faces,
DOM-level interaction tests, and any confirmation of real inference.

---

## Post-audit notes (2026-11-11 — scoring gaps, detection runtime, non-frontal landmarks)

**Method.** Audit first, then fixes. Evidence comes from unit tests and — for the first time — from the running app
driven in headless Chromium with the real MediaPipe model. The photographs in that run were **renders of one 3D head
scan** (bald, eyes closed), turned to known angles. That is enough to show what the pipeline does; it is not a
validation on real photographs, and it cannot say anything about irises, eye aperture or hairline.

**Status changes.** Detection: from "hardened, unverified here" to **runs end to end, unreliable away from the frontal
view**. PSL Scoring stays **Solid** as an engine, with open questions about what its coverage figure means (below).

### Fixed in this pass

Each defect was reproduced first — by a test, or in the running app where a browser was needed.

1. **An absent scoring input was listed once per pillar *and* once per region.** `computeScores` built
   `ScoreReport.missing` from contributions, keyed rows by `id` and cut the list at 25. With the PSL profile (65 inputs
   used in both layers) a front-only analysis showed 25 rows holding 20 inputs; five were visibly duplicated and 21
   missing inputs were not shown at all. React reported duplicate keys. *Fix:* one row per `kind:id` with `usedBy`, no
   truncation in the engine (`collectMissingInputs`), engine 0.5.1. Scores, coverage and contributions are unchanged.
2. **The AI grounding cut the missing list at 20 without saying so**, so a model could take a partial list for the
   whole. *Fix:* the total is stated and a closing line says how many inputs are not listed.
3. **The explanation trail misreported the model.** The provenance mix was printed from raw weight sums ("measured
   5454%"); the text said missing inputs were "renormalised away" even when the profile penalises them; the feature
   pillar was printed as `features`. *Fix:* shares that add up to 100%, wording taken from the profile's policy,
   `pillarLabel`.
4. **A custom metric appeared twice in a view's results** (`compute.ts` pushed it into the same array through two
   names). *Fix:* one push; test "lists a custom metric once per view".
5. **The engine version shown in the UI and written to the JSON export was a literal `"0.5.0"`** in three places.
   *Fix:* `ENGINE_VERSION`.
6. **A healthy detection logged a console error.** `INFO: Created TensorFlow Lite XNNPACK delegate for CPU.` is
   written to stderr by TensorFlow Lite on the first inference of every model instance (GPU and CPU delegate alike),
   and the WASM glue sends stderr to `console.error`. The development overlay counted it as an application error
   although landmarks had been placed. *Fix:* runtime lines are routed by the severity the runtime declared
   (`lib/detectionLog.ts`); unrecognised lines stay errors; the lines are kept for the diagnostics report.
7. **A GPU delegate that had failed was tried again for every image**, which threw away the working CPU instance and
   cost two model loads per detection. *Fix:* "GPU failed, CPU answered" is remembered until the detector is
   reset, and the result says so.
8. **The CDN was contacted on every detector start even when the local model was used** (all model URLs were probed
   up front). *Fix:* URLs are tried in order; the next one only when the previous one is missing or fails to load.
9. **A freshly imported photograph was filed under the wrong view.** `suggestView` ranked placeholder suitability
   figures when no yaw had been measured, so the first image became "three-quarter" and the following ones took
   whatever was left. *Fix:* no recommendation without a measured yaw; roles are handed out front, side,
   three-quarter in selection order (`assignRole`), read inside the state updater so a multi-file selection gets
   distinct roles. The role is still not inferred from the picture at import.
10. **The editor canvas was taller than the window**, so the photograph started below the fold on a 1440 × 1000
    screen. *Fix:* the editor fills the viewport below the top bar on wide screens; the side panel scrolls.

### Open — needs the owner's decision (nothing below was changed)

**A. The MediaPipe runtime sends usage metrics to Google.** `@mediapipe/tasks-vision` from 1.0.0 on (1.2.2 is
installed through `^1.2.2`) creates a usage logger with every task instance. It posts a small protobuf to
`https://odml.pa.googleapis.com/v1/log` with an `x-goog-api-key` header every 60 s while the instance is alive and once
more on `close()`; after a failed send it stops for that instance. Observed in the production build: one `POST` 64 s
after a detection. The package's own privacy notice says input data stays on the device and that the APIs "send metrics
about the performance and utilization of the APIs in your app to Google", and makes the app developer responsible for
obtaining informed consent from users. The logger is created unconditionally; the public API has no switch. This contradicts
`PROJECT_GUIDELINES.md` §8.2 ("telemetry … absent by design"). Options:

| Option | What it takes | Trade-off |
| --- | --- | --- |
| **Pin to 0.10.35** (last release without the logger) | `package.json` + lockfile, exact version | Older runtime line. Tried in a scratch copy: typecheck, 263 tests, production build and the same browser run pass; same landmark counts and the same positions for the points checked; **no request** to the logging host in 64 s. Not tried on real hardware or other browsers. |
| Keep 1.2.2 and block the request | a narrow guard around `fetch` for that host, or a `connect-src` policy | Stays on the current runtime; a guard depends on the library's internals, a policy logs one refused request per detector instance. |
| Keep 1.2.2 and disclose | text in the Quality tab and Settings; amend §8.2 | Metrics keep flowing; the rule has to be rewritten. |

**B. What "coverage" counts.** (1) A metric whose view was never imported is not part of its pillar at all — neither
present nor missing — so pillar coverage and the `penalize` policy ignore it, while a region that names the same metric
does count it as missing. (2) Overall coverage keeps one weight per input, and the last place that uses the input
wins (0.610 on the front-only fixture; 0.567 if the first place won — an earlier version of this note gave 0.626 / 0.582, which was wrong). (3) Under `renormalize` a headline score does not
fall as inputs go missing: the front-only fixture scores 9.35 / 10 from 61 % of the model. A minimum coverage, an
interval or a visible "partial" state would each be a scoring rule.

**C. Custom metrics are computed and shown but never enter a pillar**, so they cannot move a score. Intended or not?

**D. An adjusted landmark keeps the detector's confidence.** Dragging or nudging a detected point marks it `adjusted`
and leaves `confidence` at the detector's 0.92 (the nudge code has a ternary whose branches are identical). Whether a
human correction should count as fully trusted changes reliability-weighted scores.

**E. Autosave is debounced by 450 ms and is not flushed when the page is hidden.** A reload or tab close inside that
window drops the last edit. The browser run is consistent with that: navigating away immediately after automatic
detection lost the detected landmarks, and waiting 1.5 s first kept them. Small fix (flush on `visibilitychange` / `pagehide`), but it touches the store's single
write path, so it was left for an explicit go-ahead.

### Landmarks in non-frontal views (evidence, no code change)

One head scan was rendered at 35 poses and run through the detector. Reference positions for a turned pose are the
frontal detection re-projected with the known rotation, so the figures include the detector's own frontal error. Read
them as a trend on one head, not as a benchmark.

- **No visibility in the model output.** All 478 mesh vertices come back with `visibility` 0 and no `presence`.
  Occlusion cannot be read from MediaPipe; it has to be derived from the pose.
- **Detection range.** A face was found at yaw 0 to ±60° and at +70°; not at −70°, ±80° or ±90°. Pitch ±30° and roll
  up to 90° worked; roll 180° did not. **A true profile is not detected**, so the side view depends on manual placement.
- **Yaw is under-read.** `poseFromMatrix` returned 7.8 / 16.3 / 24.9 / 31.9 / 35.8 / 42.8 / 55.0° for true turns of
  10 / 20 / 30 / 40 / 50 / 60 / 70°. The 3D vector between the outer canthi (mesh vertices 33 → 263) gave
  8.7 / 18.4 / 27.6 / 36.4 / 42.1 / 53.4 / 67.1°. Roll was accurate.
- **Error grows with the turn, also for visible points** (percent of interocular distance, mean / max):

  | Yaw | 10° | 20° | 30° | 40° | 50° | 60° | 70° | −60° |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | visible points | 1.5 / 3.1 | 3.1 / 8.7 | 3.5 / 8.4 | 5.0 / 10.7 | 5.9 / 14.0 | 6.4 / 16.9 | 9.0 / 21.1 | 11.5 / 29.0 |

- **Hidden points are reported as detected.** From 10° the far-side gonion, zygion, malar point and tragion are
  behind the head; from 20° also the far alare and mid-jaw point; from 30° the far subalare; at 40–50° 11 of 44 mapped
  points; at 60° 14; at 70° 18. All are written as `detected` with the confidence of a visible point (0.92 under a
  front role, 0.87 under a three-quarter role). At 60° their error averages 17 % of the interocular distance and
  reaches 49 %.
- **Consequence that is visible in the app:** the editor's symmetry read-out for the same head is 0.24 % of face width
  in the frontal render and 12.79 % in the 40° render — a pose artefact shown with the same authority.
- **Why, in the code:** `mapMeshToLandmarks` maps every landmark that has mesh vertices, whatever views the
  catalogue declares for it; confidence depends only on the *role* the user gave the image (0.92 front, × 0.95
  three-quarter, fixed reductions for a few groups under the side role), never on the measured pose;
  `hiddenInProfile` is read by the mapping but no catalogue entry sets it; metrics for the side view always take the
  left landmark of a pair; there is no "estimated" or "unavailable" state for a detected point. This sits badly with
  rules 3 and 8 of the guidelines (no invented data, uncertainty is stated).

Proposed direction, to be agreed before any code: derive yaw from the canthal vector; give every detected landmark a
pose-derived state (`visible`, `estimated`, `hidden`) with per-landmark thresholds; do not emit hidden points (they
become "missing" and go to manual placement); label and down-weight estimated ones; pick the near side of a pair in
three-quarter and side metrics; decide which metrics may be computed from a three-quarter view at all. Each of these
changes which inputs exist and therefore scores, which is why none of it was done unasked.

### What this pass did not establish

- Accuracy on real photographs: no real image was used. A small consented set of real photographs with hand-placed
  reference landmarks is the missing piece.
- Anything about irises, eye aperture or hairline (the scan has closed eyes and no hair).
- A real GPU delegate failure, timings on real hardware, touch input, browsers other than Chromium.
- The CDN fallback succeeding (the model CDN is unreachable from the sandbox; the model was served locally).
- Live AI calls (no keys in this environment).

---

## Follow-up to the 2026-11-11 notes (second pass, 2026-11-11 / 12)

What happened to the open items after the owner answered. Items not listed are unchanged.

- **E. Autosave — fixed.** The defect was wider than the debounce: the pending save was tied to "whatever is open",
  was not cancelled by a delete or a wipe, and nothing ran when the page was hidden. A save queue is now the only
  writer; hiding the page issues the write at once and journals the unsaved state; the next start applies a journal
  entry only to a record that still exists and is older. 0 of 12 edits survived an immediate reload, navigation or
  tab close before; 24 of 24 after (Chromium, production build). See `docs/archive/development-log.md`.
  The same analysis edited in two tabs — the last save won — was fixed in the third pass (2026-11-12 / 17): the
  second save is refused and a person chooses; see `docs/archive/development-log.md`.
- **A. MediaPipe usage metrics — measured, decision pending.** Two full benchmark runs: 0.10.35 returns landmarks
  identical to 1.2.2 to the last bit on every test image and both delegates, is not slower, uses about 20 MB less
  memory and a 31 % smaller WASM download, and makes no third-party request; 1.2.2 reports library version, task type,
  counts and timings to Google a minute after a detector is created and on close. Recommendation: pin 0.10.35
  exactly. Evidence, limits and the decoded report: `docs/research/mediapipe-benchmark.md`. The dependency was not changed.
- **Non-frontal landmarks — designed.** `docs/design/landmark-visibility.md`: states, calibrated pose with a range,
  pose table plus a per-image mesh test, near/far side, pose ranges per metric, options compared, five questions.
- **B, C, D (scoring semantics) — designed.** `docs/design/scoring-semantics.md`: one vocabulary for the state of an
  input, the difference between a missing photograph and a missing point, two coverage figures, custom metrics,
  confidence of adjusted landmarks; seven decisions with the numerical effect of each. No formula changed.
- **Interaction test harness** (item 12 of the original priority list) **— delivered** as `e2e/`: 48 browser tests on
  synthetic images, a validation on real photographs that needs the owner's photographs, and the benchmark.

### Found in the second pass (not fixed unless stated)

1. **Pressing *Detect* again discards hand-placed and hand-corrected points of that view.** `toLandmarkSet` carries
   only custom landmarks over. On a view where the detector finds a face, manual work is replaced without a warning
   (one undo step while the page is open). Needs a decision on the intended behaviour; proposed in the visibility
   design: keep `manual`, `adjusted` and `custom` points and say how many were kept.
2. **The delegate changes the result.** CPU and software-GPU landmarks for the same image differ by up to 5.6 px
   frontal and 19 px at 60° (1024 px image), identically in both MediaPipe builds. FaceLab prefers the GPU, so the
   same photograph can be measured differently on two machines. Unexamined on real GPUs.
3. **With no side photograph, 21 of 30 side metrics are not reported at all** — neither present nor missing — and the
   "Side harmony" pillar is empty with coverage 0 while the other metric pillars read 100 %. (The front-only fixture
   scores 9.35 / 10; an earlier note in this file said 9.12, which was wrong and has been corrected.)
4. **Two tabs on one analysis overwrite each other**: the last save wins. Unchanged by the autosave fix.
   *Fixed in the third pass:* a write goes through only while the stored record is a version its tab has seen;
   otherwise nothing is written, the change stays in its tab and the tab asks which version to keep.
5. **A drag shorter than one frame is not committed** (two pointer events, no render between them): the commit uses
   the last rendered preview. Not reachable by hand; a script can do it.
6. **Stale WASM after a version change — fixed.** `npm install <package>@<version>` does not run the project's
   `postinstall`, so `public/mediapipe/wasm` kept the previous version's binaries next to the new JavaScript. The sync
   script now empties the folder before copying; the benchmark document describes the safe order of steps.
7. **`^1.2.2` is a caret range** on a library that reports to a third party; 1.2.3 was published during this pass.
   Whatever release is chosen should be pinned exactly.

---

## Follow-up after the third pass (2026-11-12 … 22)

What the owner decided after the second pass, and what was done. Details and limits: `docs/archive/development-log.md`.

| Item above | Status now |
| --- | --- |
| A. MediaPipe usage metrics; item 7, the caret range | **Fixed.** Pinned to exactly 0.10.35; a unit test holds the pin and the browser suite fails on any foreign request. |
| Item 1 — *Detect* discards a person's points | **Fixed.** A run replaces the detector's own points only; a result that arrives after the view changed is discarded and says so. A landmark a person *deleted* still comes back. |
| Item 2 — the delegate changes the result | **Reduced, not removed.** CPU unless somebody chose the GPU; the delegate is recorded with every landmark set. Two machines now agree by default; a person who chooses the GPU gets other positions, and the record says which. |
| Item 3 — side metrics neither present nor missing; B.(1) | **Fixed in what is shown** (engine 0.5.2): a pillar lists every metric of its category, and each absent one says what it needs. What the score does about them is unchanged. |
| B.(2) — coverage depends on iteration order | **Fixed** (0.5.2): coverage is computed per pillar and region and blended like scores. The figure changed (front-only fixture 61.0 % → 55.1 %) and is not comparable with older snapshots, which are marked. |
| B.(3) — the headline does not fall as inputs go missing | **Labelled, not changed.** "Partial model" under 80 % model coverage. The number itself is a scoring rule and still the owner's decision. |
| C — custom metrics are never scored | **Said** ("not scored", with the reason). Whether they should be scored: undecided. |
| D — an adjusted landmark keeps the detector's confidence | **Open.** It moves scores; needs a plan with numeric-impact tests. |
| Item 4 — two tabs overwrite each other | **Fixed** (see above). |
| Item 5 — a drag shorter than one frame | Unchanged. |
| Non-frontal landmarks | Unchanged in the product: hidden points are still written as detected, a true profile is not detected. Designed, and the design's first experiment was run in the test harness (2026-11-22): a visibility test on the detector's mesh stops most hidden points but not all — 2 % to 11 % of the hidden landmark readings on the scan still pass as visible — so the design's own acceptance check is not met. `docs/research/mesh-visibility-experiment.md`. What follows from that is undecided. |
| Accuracy on photographs | Still unmeasured. Every browser test uses renders of one head scan. |

New in this pass:

1. **The photograph did not take pointer input** — the overlay had been `pointer-events: none` since the merge into
   `main`, so placing with the add tool, guided placement and panning by the background were dead. Fixed; the browser
   suite now places, drags and deletes on the photograph.
2. **The Scoring page was wider than a phone screen** (422 px at a 390 px viewport). Fixed there. The report, Compare
   and Profiles are still wider than a 320–360 px screen.
3. **The first automatic snapshot of a new analysis is empty**: it is taken some 35 ms after creation, before
   detection has delivered a point, and the next automatic one comes ten minutes later. Not changed.
4. **The overview said "0 side-view metrics cannot be evaluated"** without a side photograph. Fixed (30).

---

## Follow-up after the fourth pass (2026-11-22)

Three items were worked on. Details, figures and limits: `docs/archive/development-log.md`,
`docs/research/real-photo-evaluation.md`. Items not listed are unchanged — among them D (an adjusted landmark keeps the
detector's confidence), item 5 (a drag shorter than one frame), the pages wider than a phone screen, and the empty
first automatic snapshot.

| Item above | Status now |
| --- | --- |
| Accuracy on photographs | **Measured once, on one studio dataset** (MUCT, 3755 photographs, hand-placed landmarks, head turns up to about 21°). Frontal: median 3.6 % of the interpupillary distance, 90th percentile 9.6 %. Weak: inner brow ends, alar base, chin; the nose and the far side of the face under a turn; small faces. Unmeasured: larger turns, real occlusion, photographs outside a studio, age and skin tone, 11 of 45 detectable landmarks. The figures describe that dataset, not detection in general. **The dataset's terms ("freely available for academic use") are unresolved for this project; it is not used further until they are settled** — next: COFW, CC-BY 4.0 (`real-photo-evaluation.md` §1, §6). |
| Non-frontal landmarks | Unchanged in the product. New evidence from real faces: all 1420 points that annotators marked as hidden by the nose or the side of the face were returned as detected, at about 11° and 21° of yaw. |
| Item 1, last sentence — "a landmark a person deleted still comes back" | **Fixed.** A removal is recorded in the landmark set; a run leaves the landmark out until a person places it, puts it back, or allows detection for it. |
| E. Autosave | **Extended.** The journal copy is made when the change is made, not when the page is hidden, so a page that gets no event — a crashed renderer, a discarded tab — loses nothing the next start cannot restore. One journal slot per tab. Not covered, and not coverable from a page: the browser or the machine going down before `localStorage` reaches the disk. |

New in this pass:

1. **The journal was shared between tabs.** One `localStorage` key per analysis: with two tabs holding unsaved
   changes of one analysis, the second copy replaced the first. Before journaling on change this needed both tabs
   to be hidden with unsaved changes; with it, it would have happened on every edit. Fixed with one slot per tab.
2. **A tab opened while another is about to save announces a restored change** although nothing was at risk. The
   stored data is right. Not fixed; it needs a way to tell a live tab from a dead one (Web Locks).
3. **`migrateAnalysis` does not look inside a landmark set.** A damaged `points` entry in a hand-edited backup is
   stored as it is. Only the new `removed` records are checked. Not changed beyond that.


---

## Follow-up after the fifth pass (2026-11-22)

Details, figures and limits: `docs/archive/development-log.md`. Items not listed are unchanged.

| Item above | Status now |
| --- | --- |
| Pages wider than a phone screen | **Fixed, and it was more than width.** Five of 17 routes were wider than the screen somewhere between 320 and 390 px; the other twelve fitted and were not usable: tables that scrolled sideways and dropped columns, chart labels under 4 px, buttons 24 px high, the save status hidden, FaceGPT's saved conversations not reachable. Now every route at 320, 360, 375, 390 and 430 px is as wide as the screen, with 40 px controls, no cut text, and each view checked for what it is for. Held by `e2e/synthetic/responsive.e2e.ts` (99 tests). Emulated in Chromium; no real phone. |
| Touch in the editor | **New.** Tap selects the nearest landmark within reach; drag moves the selected one and pans otherwise; two fingers zoom; a cancelled gesture commits nothing. Nine browser tests by emulated finger at each width. |
| "A tab opened while another is about to save announces a restored change" (new item 2 of the fourth pass) | **Fixed.** Start-up tells a live tab from a dead one by a Web Lock and sorts each journal entry into restored / already stored / open elsewhere / conflict / failed; only the first is announced. Without Web Locks it waits up to 2.5 s for a sign of life and otherwise behaves as before. |
| A removed landmark stays removed (fourth pass) | **Checked, no defect found.** Ten tests added on undo / redo and backup round trips, among them 300 random histories. |
| The empty first automatic snapshot | **Reproduced and described; not changed.** Cause: the rule asks for a landmark set, not for a point. Besides the empty row in History it leaves a new analysis without a score on the dashboard for at least ten minutes and never records what the detector returned. Four variants and the tests for them: `docs/design/first-snapshot.md`. Waits for the owner. |
| D — an adjusted landmark keeps the detector's confidence | **Analysed with numbers; not changed.** The value kept is a constant from a table, not a measurement. Five rules for a corrected point compared on four sets of photographs: the headline moves by at most 0.51 of 100, in either direction. "Confidence 1" is no longer the recommendation. `docs/design/scoring-decisions.md` §3. Waits for the owner. |
| D2 — `penalize` and a missing photograph | **Analysed with numbers; not changed.** Today's rule is one consistent rule in the pillar layer and the opposite one in the region layer; a profile without regions is never penalised for a missing photograph. Same document, §2. Waits for the owner. |
| B.(3) — the "partial" label at 80 % | **Shown to mislead; not changed.** A front-only analysis with every feature rated reads 80.5 % and loses the label with 30 inputs and a whole pillar missing; 96 and 97 of 123 inputs both print "80%", one labelled partial. A replacement without a threshold is proposed. Same document, §4. Waits for the owner. |
| Accuracy on photographs | Unchanged in what was measured. **Whether the project may use MUCT at all is now recorded as unresolved**; it is not used further, and the run draws no picture of a photograph any more. Next: COFW, CC-BY 4.0. `docs/research/real-photo-evaluation.md` §1, §6. |
| Non-frontal landmarks | Unchanged in the product; nothing built. Alternative sources of visibility information and a validation plan: `docs/design/landmark-visibility-sources.md`. |

### "Task D"

The brief of this pass asks whether the open item **D** above — "an adjusted landmark keeps the detector's
confidence" — is a "Task D" that an earlier brief is said to have left out.

What can be established from the repository: the letter D was given by this audit, on 2026-11-11, to the fourth of
its own open items (A: MediaPipe's usage metrics; B: three scoring behaviours; C: custom metrics; D: this one; E:
autosave). The same item is decision D5 of `docs/design/scoring-semantics.md`. Neither the repository, nor its
history (`git log --all`, searched by message and by content), nor pull request #1 contains the words "Task D" or
"Zadanie D", and no brief text is stored in the repository.

So: **it cannot be confirmed that item D of this audit is the missing "Task D"** — the brief that would say so is
not available here, and nothing is assumed about it. If "Task D" does mean the confidence of a corrected landmark,
it is treated in full in `docs/design/scoring-decisions.md` §3. If it means something else, it has not been done,
and the owner would have to say what it is.

### New in this pass

1. **A tap with "Add point" on a touch screen opened the name dialog and closed it again** — or pressed one of its
   buttons — because the click the browser adds after a tap went to the dialog the tap had just opened. Found by the
   phone tests. Fixed: a touch that begins on the photograph produces no click.
2. **The phone work broke two wider widths before it was caught.** Telling the top bar's save status to keep its
   width pushed "New analysis" past the edge between 768 and about 1100 px. Found by comparing screenshots of all 17
   routes at four widths with the previous build (36 of 68 identical; the rest differ where something was unreadable
   before). Fixed, and the suite now checks 600, 768, 1024 and 1280 px for fitting.
3. **A three-quarter photograph beside a frontal one adds nothing to a score.** All 44 metrics it can supply are
   front metrics, and the front result is preferred. No page says so. Not changed.
4. **"Low confidence: 0 — all values well-supported" cannot say anything else.** The mark is reliability under 0.55;
   the lowest the detector's table allows is 0.5875. Not changed.
5. **`LandmarkDef.hiddenInProfile` is set on no landmark.** The detector reads it; the catalogue never sets it. The
   profile discount applies to the eye and brow groups only. Not changed.
6. **The Settings label "Freeze a snapshot each time you save"** describes a rule that takes at most one in ten
   minutes. Not changed.
7. **The MUCT run wrote pictures of eight people's photographs** to a git-ignored directory, on the strength of a
   permission that covers academic papers. Removed.

---

## Follow-up after the seventh pass (2026-11-26) — stability and data integrity

A pass around one reported defect (a data-loss race in "Keep both") and an audit of the critical paths:
create, import, the three conflict choices, export, copy, delete, delete-all, save and recovery, two
tabs, photographs and their lifetime, snapshots, undo/redo. Scoring, detection, the landmark model,
stored formats and dependencies are untouched. Details and test names: `docs/archive/development-log.md`.

| # | Class | Item | Status |
| --- | --- | --- | --- |
| 1 | **Critical** | **"Keep both" dropped edits made while it ran.** The copy was built from the state the notice described; the analysis was then reset with `saveQueue.discard`, which took whatever the queue held by then — including edits made during the photograph cloning or the copy's write. They existed nowhere afterwards. | **Fixed.** The copy is rewritten with the newest queued state; the decision closes only when the queue holds nothing missing from the copy, in one task with no `await` between the queue removal and the reset (`dropCurrent`). Held by `tests/keep-both.test.ts` (20) and one browser case (not run here). |
| 2 | **High** | **An export could omit the newest changes silently.** The export reads storage; a change waiting for its quiet period, or held after a failed write, was not in the file, and nothing said so. | **Fixed.** `beforeExport` writes pending changes first and names the analyses whose newest change is not stored (failed write, or a conflict that is another tab's record); Settings warns with those names. Held by three tests. |
| 3 | **Medium** | **Orphaned blobs after a failed copy.** `cloneImages` left behind the blobs it had already written when a later one threw, and a copy that could not be stored left all of them. | **Fixed.** `cloneImages` and `discardClones` remove what a failed copy wrote; "Keep both" also keeps the copy's id for a second attempt (`pendingCopies`), so a retry does not make a second copy. Held by one test. |
| 4 | Low | "Keep mine" on an analysis the other tab deleted restores it without photographs (L8), and the confirmation says so. | Unchanged, intended — not a defect: the person has been told. |
| 5 | — | A detection run that lands after the page changed view or analysis. A suspect (the quality report could belong to another photograph), checked: both the landmarks and the report are guarded by `detectionStillApplies` before anything is written, and the report goes into the image the run started on, found by id. | Sound; no change. |
| 6 | — | A delete-all while another tab has an unsaved change. | Examined; no reachable loss found, nothing changed. |

Checked and found sound: the import transaction (validate and decode before any write, a single readwrite
transaction, an explicit abort, `skip` by default); snapshots (frozen in the record, kept by recovery,
read by History from the library); the follow path for a tab with nothing unsaved; undo/redo being
dropped when the open analysis is replaced from storage; `removeAnalysis` waiting for a write in flight
before the delete; the editor's detection merge. No regression was found in landmark removal through
Detect, manual points, the editor, scoring and coverage, import roles, history, the responsive layout or
touch handling; nothing there was changed.

## Follow-up after the sixth pass (2026-11-26)

A pass of validation before review: nothing a user sees changed except one line of text in Settings. Details and
figures: `docs/archive/development-log.md`. Items not listed are unchanged, and **every decision listed as waiting for the
owner still waits** — they are gathered, with what follows from each answer, in
[`decisions-before-release.md`](../decisions-before-release.md).

| Item above | Status now |
| --- | --- |
| Non-frontal landmarks — "the measured yaw under-reads" | **Measured.** The other half of the design's step 1: every head angle the app reads against the rotation the harness applied, on 372 renders of the one scan. The yaw the app stores is 0.83 of the turn up to 35° and 0.74 beyond 55° (median error 1.1° / 4.8° / 9.5° / 15.1° by range); the fallback used when no pose is stored has a median error of 12° to 17° in every range; roll is within 1.3° on a head that is not turned and follows a tilted eye line on one that is. A fitted table holds for pure turns and not for a turn with pitch or roll. `docs/research/pose-calibration.md`. **No pose logic was added to the app and no limit was moved.** A good pose reading is not evidence that a landmark is visible. |
| New item 6 of the fifth pass — the Settings label | **Fixed (text only).** It now reads "Freeze a snapshot when changes are saved — at most one every 10 minutes". The setting, its key, its default and the rule are what they were; a unit test ties the words to the rule's interval and a browser test holds that the switch still sets the same setting. |
| New item 5 of the fifth pass — `hiddenInProfile` | **Examined; conclusion below. Nothing changed but the comment on the field.** |
| Two tabs; autosave (E) | **Listed in one place**, each limit checked against the code again: `docs/saving-limits.md` (24 limits). Four had not been written down. One of them matters in ordinary use — see "New in this pass", 1. |
| Phones | Unchanged: emulated only. A checklist for a real device is in `docs/phone-test-checklist.md`; **nobody has run it.** |

### `hiddenInProfile`

**Conclusion: it is an unfinished marker, not a decision — and it should stay unset.** Setting it would not do what
its comment says, and where it would do anything it would move scores. It is one face of the open problem this
audit already lists ("a point hidden by the head is still reported as detected"), not a separate defect.

What the history shows (the three files at each of the 13 commits of pull request #1, read through the GitHub API —
the local clone starts at the merge — and `git log -S hiddenInProfile` over this branch):

- The field was declared in the first commit of the project (`cb96b5f`, 2026-11-08) next to `manualOnly`, with the
  comment "Landmark is not observable on a true profile; side-view detection must not invent it".
- The one place that reads it arrived the same day (`792d44a`): `mapMeshToLandmarks`, under the side role,
  `if (def.hiddenInProfile || def.group === "eye" || def.group === "brow") confidence = 0.45`.
- **No catalogue entry has set it in any commit.** `manualOnly`, declared beside it, was filled in at once (six
  landmarks). The development log of that day lists both as "markers" of the catalogue.
- No document, commit message or comment records a decision to leave it empty. Intent cannot be established; what
  can be said is that the job was given to a rule by group (eye, brow → 0.45; ear → 0.60) and the flag was left
  beside it.

What it would do if it were set. A unit test (`tests/scoring-decisions.test.ts`, "`hiddenInProfile`: what setting it
would and would not reach") holds the counts of point 2 and of the paragraph after the list — which landmarks the
side metrics read, which keep 0.92 under the side role, that every mesh landmark is written onto a side picture as
`detected`, the six placed by hand — and that no catalogue entry sets the flag. Points 1 and 4 are read from the
code and reasoned, not tested. Point 3 was tried once and put back: with the flag on `gonion.l`, six tests of that
file fail, and the score of the front-and-profile fixture moves from 8.07 to 8.09. Point 5 rests on the pose
calibration.

1. **Not what its comment says.** The reader lowers a confidence; the point is still written as `detected`. Nothing
   is withheld.
2. **Almost nowhere would it reach a score.** The 30 side metrics read 20 landmarks. Of the 45 landmarks the mesh
   supplies they read ten midline points, the two ear points (already 0.60) and the gonion pair. The 16 eye and brow
   landmarks the existing discount applies to are read by **no** side metric — that discount changes a number in the
   editor and no score. Of the 14 paired landmarks that keep 0.92 under the side role (alar, subalar, mouth corner,
   gonion, zygion, malar, mid-jaw — on a profile one of each pair is behind the face), only the gonion pair is read.
3. **Where it would reach a score, that is a scoring change.** On the gonion pair or a midline point it lowers the
   reliability, and so the weight, of profile metrics. That belongs with D5 (what a confidence is) and waits for the
   same decision.
4. **It cannot say the thing that is needed.** Which member of a pair is hidden depends on which way the head
   faces — on the picture, not on the definition. A flag on the definition can only mark both.
5. **The case it names is the case in which the code that reads it does not run.** On a true profile the detector
   finds no face (on the scan it is lost after −58° and +63°, `docs/research/pose-calibration.md`), so nothing is mapped and
   the side view is placed by hand. The flag would act only on a picture that was given the side role and is turned
   less than a profile.

What "not observable on a profile" is done with today: the six landmarks only a profile shows have no mesh vertices
and are `manualOnly`; everything the mesh supplies is written onto a side picture whatever views the catalogue lists
for it (29 of the 45 do not list the side view).

Recommendation, **not carried out**: leave it unset now; remove the field and its one reader when the visibility
question is decided, because every direction in `docs/design/landmark-visibility.md` and
`landmark-visibility-sources.md` decides visibility per point and per picture, which this flag cannot express.
Removing it changes no stored data — `LandmarkDef` is the catalogue's type and is never stored; a custom landmark
(`CustomLandmarkDef`) has no such field — but it is a change to the model and was not asked for. Done in this pass:
the comment on the field now says what is the case.

### New in this pass

1. **Only analyses are protected against a second tab.** Settings, scoring profiles and FaceGPT conversations are
   written as they come: the tab that writes last wins, nobody is asked and nobody is told. Settings are
   written as one object, so a tab that changes one setting puts every other setting back to what it remembered —
   automatic snapshots switched off in one tab are on again after another tab, opened earlier, changes anything
   else. Held as it is today by `tests/save-scope.test.ts`; `docs/saving-limits.md`, L10, sizes what changing it
   would take. Not changed.
2. **A tab that stays open does not store what a crashed tab left behind**; the next page that is loaded does.
   Until then the change exists only in the journal. Same document, L16; held by a test. Not changed.
3. **FaceLab never asks the browser for persistent storage.** What it stores is "best effort" and can be evicted by
   the browser; the only copy outside the browser is an export a person makes. Same document, L6. Which browsers
   evict when was not examined. Not changed.
4. **The yaw the app falls back to when a landmark set carries no pose does not measure the turn — of the one scan
   it was tried on.** `yawFromLandmarks` reads −11.7° on the frontal render, and its median error is 12° to 17° in
   every range of the sweep; the 12° at which `composeQuality` starts to warn is passed at a turn of −1° on one side
   and +4° on the other. It applies where a set has no stored pose — one placed by hand, as a side view is; a set the
   detector writes carries one. The scan has its eyes closed, and the formula is a ratio of the two eye openings:
   how it behaves on open eyes was not measured. `docs/research/pose-calibration.md`, finding 4. Not changed.
5. **The roll the app stores is the tilt of the eye line, and on a turned head that is not the head's roll.** With
   the 10° of pitch every render carries, a turn of 40° tilts the line through the pupils by 8° to 10° with no roll
   applied; the reading passes the 4° at which `composeQuality` warns at a turn of −21° / +24° and the 8° at which it
   reports an error at −31° / +36°. Same document, finding 8 and "After the first run". Not changed.

