# FaceLab product & codebase audit

Date: 2026-11-08 · Branch `arena/3fc77b43-psl-rating` · Engine 0.5.0 · 91 metrics · 51 landmarks · 123 tests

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
   no migration path (`docs/development-log.md` records this as known).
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
implemented in this pass (see `docs/development-log.md` and `docs/roadmap.md` Phase 1). #2 and #3 are the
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

