> **Archived 2026-12-02.** This document records the first development passes (November 2026) and is kept for
> history. It is no longer maintained; the current direction is [`docs/roadmap.md`](../roadmap.md) and the map of all
> documents is [`docs/README.md`](../README.md).

# FaceLab roadmap

Live document. It is a **direction, not a contract**: phases are ordered by dependency and value, and items
can move between phases when a better opportunity appears. Every item names the modules it touches so a
change stays modular.

- Audit behind the priorities: [`docs/archive/audit.md`](./audit.md)
- Architectural rules that must survive any change: [`PROJECT_GUIDELINES.md`](../../PROJECT_GUIDELINES.md)
- What was actually verified, per pass: [`docs/archive/development-log.md`](./development-log.md)

Status legend: ☑ done · ◐ in progress · ☐ planned · ◇ stretch / idea

---

## Phase 0 — Foundation (complete)

☑ Deterministic measurement engine (51 landmarks, 91 metrics, evidence-tagged bands)
☑ Landmark editor with detection, manual placement, measurements, undo/redo
☑ Scoring profiles, reliability weighting, coverage and overrides
☑ Server-side AI transport with a grounded context and consent gate
☑ Local-first storage, export/report, compare, history, profiles, settings
☑ Persistence boundary + schema v2 migrations + ownership fields + portable backup v2
☑ 563 unit + SSR tests in 28 files (incl. migration of a real v1 database, two tabs over one database, 216 scoring
   scenarios compared with a record of the previous engine), production build green

---

## Phase 1 — The instrument (current)

Goal: the analysed face and its geometry become one readable surface. Overlays stop being decoration and
start carrying the numbers.

### Functional

☑ **Geometry guide layer** — facial thirds, fifths, symmetry axis with mirror connectors, interpupillary
line, and (profile) Frankfurt horizontal, facial plane and mandibular plane. Deterministic, built from the
same `LandmarkResolver` the metrics use; each guide reports which landmarks it is waiting for.
☑ **Annotated measurements** — distance, ratio, angle, midpoint and symmetry constructions draw their value
on the canvas; angles get a real arc at the vertex.
☑ **Canvas label rendering** — labels on points, segments, lines and arcs with legible chips; the primitive
model finally renders what it declares.
☑ **Arrowheads** for directed segments (facial planes, vectors).
☑ **Live guides while editing** — toggle any guide in the editor; the geometry follows drags in real time.
☑ **Annotation toggle** — hide every guide/value label and keep the geometry when the image gets busy.
☑ **Metric focus** (pulled forward from Phase 3) — pick any metric defined for the current view; its own
construction is drawn over the image against a live resolver, with value, score, reliability, formula and a
deep link to the detail drawer. Metrics without an overlay draw their declared source landmarks instead.

### Technical

☑ `domain/analysis/guides.ts`: pure guide builders returning `OverlayPrimitive[]` + missing-landmark
reporting + captions; no React, no store access.
☑ `measurementOverlay()` in `domain/analysis/measurements.ts`: one function produces the annotated
primitives used by the editor *and* the analysis pages, so values cannot diverge.
☑ Arc sweep-direction fix (cross-product based, always the minor arc).
☑ Unit tests for guide geometry, guide determinism, missing-input reporting and measurement annotations.

### Visual

☑ Segment/arc labels with dark chips and non-scaling strokes; points get a subtle halo when active.
☑ Guide styling stays muted so it never competes with landmark points.
☐ Per-layer opacity control (deferred: the tone system already de-emphasises guides).

---

## Phase 2 — Precision

Goal: landmark accuracy becomes measurable and improvable, not a matter of luck.

☑ **Loupe** — 4× inset tracking the selected/dragged point (parked top-right so it never covers the point itself),
   with crosshair and live pixel coordinates; hidden while the image is rotated.
☑ **Snapping** — to the symmetry axis and to a neighbour's vertical/horizontal, screen-space tolerance, dashed
   indicator plus HUD label, Alt disables it; enabled only for the select tool.
☑ **Centre on landmark** — `F` or the crosshair in the landmark card pans/zooms exactly onto the point.
☐ **Mirror editing** — moving a landmark optionally moves its homologous partner about the estimated axis.
☑ **Wheel zoom (cursor-anchored), drag-to-pan from empty canvas, double-click reset** — delivered with the
   clipboard/detection stabilisation pass, now backed by pure viewport maths (`domain/geometry/viewport.ts`)
   with bounded pan and constant-size markers at any zoom.
☑ **Pinch zoom** — two fingers zoom around the point between them and move the view (`domain/geometry/touch.ts`;
   exercised by emulated touch only, never by two real fingers — `docs/phone-test-checklist.md`, section C).
☐ Fit-to-face shortcut and a keyboard shortcut overlay (`?`).
☑ **Landmark search & jump** — catalogue search with status filter; jump/centre is one action away.
☐ **Placement guidance** — the full catalogue description, region crop and "what it is used for" list while
   placing; confidence override per point.
☐ **Point locking** and multi-select (box select, group nudge).

### View-aware detection — designed, not built: [`docs/design/landmark-visibility.md`](../design/landmark-visibility.md)

Evidence from 35 rendered poses of one head scan: the mesh has no visibility data, hidden far-side points are written
as `detected`, yaw is under-read, and a true profile is not detected. The design proposes the states `detected` /
`estimated` / `unavailable`, a calibrated pose with a range, a pose table plus a per-image mesh test, near/far-side
aliases and a pose range per metric. It ends with five questions for the owner and a six-step plan whose first three
steps change nothing a user sees. Every later step changes which inputs exist and therefore scores.

◐ Design written and waiting for answers (§14 of the design; a sixth question was added by the experiment).
◐ Step 1 — experiment in the harness.
   ☑ The mesh visibility test against the rendered scan (2026-11-22, `npm run exp:visibility`,
     [`docs/research/mesh-visibility-experiment.md`](../research/mesh-visibility-experiment.md)). **Answer: §5.2 does not hold as
     written.** The test stops most hidden points and not all — 2 % to 11 % of the hidden landmark readings pass as
     visible, 4 % to 7 % of the visible ones are withheld, and the pose table next to it does not close the gap.
   ☑ Pose calibration (2026-11-26, the second experiment of `npm run exp:visibility`,
     [`docs/research/pose-calibration.md`](../research/pose-calibration.md)): every head angle the app reads against the rotation
     applied, on 372 renders. **Answer: the stored yaw is 0.83 of the turn up to 35° and 0.74 beyond 55°; a fitted
     table corrects a pure turn to within 4° and is off by up to 18° once pitch or roll is added.** No table was
     adopted, no limit moved; a pose reading is not evidence of visibility.
☐ Step 2 (pure pose and visibility functions) — waits for the decision on the direction (question 6 of the design;
   decision 5 of [`docs/decisions-before-release.md`](../decisions-before-release.md)).

☐ **Yaw from the canthal 3D vector** instead of the transformation-matrix decomposition; view suitability from it.
☐ **Pose-derived landmark state** — `visible`, `estimated`, `hidden`, with per-landmark thresholds. Hidden points are
   not emitted (they become "missing" and go to manual placement); estimated ones are labelled and down-weighted.
☐ **Near-side selection** for paired landmarks in three-quarter and side metrics (today: always the left one).
☐ **Which metrics a three-quarter view may feed** — the symmetry read-out is 0.24 % on a frontal render and 12.79 %
   on a 40° render of the same head.
☐ **Profile views** — the pinned MediaPipe loses the face at about 60° of turn (on the scan, in steps of 1°: after
   −58° and +63° on the CPU; the edge is ragged, and the GPU delegate found one as far out as +74°). A true profile
   is never detected. Keep manual placement first-class there, or evaluate another detector.
☐ **Role from the picture** — after detection, compare the measured yaw with the role chosen at import and say so
   when they disagree (import itself cannot infer the role).
◐ **Real-photograph validation** — the tooling exists (`npm run test:photos`, `e2e/real/README.md`): per-landmark
   error against hand-placed reference points, photographs never committed. Measured once on one public studio
   dataset (MUCT, 2026-11-22, `docs/research/real-photo-evaluation.md`) whose terms for this project are unresolved; on
   photographs of the project's own, with consent, nothing has been measured — that set does not exist yet.

### Technical

☐ Editor state persistence (tool, layer toggles, zoom) per analysis, with an explicit reset.
☑ Browser suite in the repository (`e2e/`, `npm run test:e2e`, 203 tests): import, detection, placing / dragging /
   deleting with undo and redo, *Detect* over a person's points and over removed ones, autosave across reload /
   navigation / tab close / a crashed renderer / a store that rejects writes, two tabs on one analysis, what the
   Scoring page says about a score, missing model, every route, third-party hosts. Synthetic images only; see
   `e2e/README.md`.
☑ Every view usable on a phone: 17 routes at 320 / 360 / 375 / 390 / 430 px, touch handling in the editor, held by
   99 browser tests (emulated in Chromium; no real device). Wider screens checked for fitting at four widths.
☑ Detection measured against hand-placed landmarks on real photographs — one studio dataset (MUCT;
   `npm run eval:muct`, `docs/research/real-photo-evaluation.md`). **Whether the project may use MUCT is unresolved; no
   further use until it is settled.**
☐ Owner decisions — all six on one page, [`docs/decisions-before-release.md`](../decisions-before-release.md) —
   each with variants and numbers ready: `penalize` and a missing photograph (D2), the confidence
   of a corrected landmark (D5), what replaces the 80 % "partial" label (`docs/design/scoring-decisions.md`); the
   first automatic snapshot (`docs/design/first-snapshot.md`); the direction of the visibility work and whether COFW
   may be obtained (`docs/design/landmark-visibility-sources.md`); MUCT's terms.
☐ The same for what that dataset lacks, in the order of §6 of that document: real occlusion (COFW), large turns and
   visibility (Menpo 2D, MERL-RAV), in-the-wild quality (WFLW / 300-W), and an annotation of FaceLab's own for the
   landmarks no dataset has. Each needs the dataset obtained under its terms, on a machine that can reach it.
☐ Extend it: guide toggles, the loupe and the snapping indicator, keyboard nudging, measurements of more than two
   points; a phone lying on its side (never tested — one emulated look, `docs/phone-test-checklist.md` section H).
☐ A real phone: the checklist of `docs/phone-test-checklist.md` is written and has not been run.
☐ Run it somewhere automatically (there is no CI) and in a second browser engine.
☐ Landmark-set fingerprint + incremental computation cache.

---

## Phase 3 — Explanation

Goal: every number can be traced to geometry, evidence and consequence in one click.

☑ **Metric focus mode in the editor** — delivered in Phase 1 (construction, value, score, reliability, deep link).
☐ **Pin across views** — keep a focused metric visible when switching front/profile, with an explicit
   "not defined for this view" state instead of silently clearing it.
☐ **Expandable metric stories** — construction (already), reference provenance, sensitivity to landmarks,
   and "what would move this value" guidance, structured as sections rather than one paragraph.
☐ **Overlay everywhere** — metric rows in Harmony / Dimorphism / Features open the construction in place,
   with zoom; no page navigation.
☐ **Feature anchors** — low/typical/high reference descriptors per feature and a cropped image view.
☐ **Sensitivity report** — perturb landmarks ±1–2 px, recompute, show per-metric and per-pillar intervals;
   surface "this score is within measurement noise" explicitly.

---

## Phase 4 — Comparison & progress

Goal: change over time and between states is a first-class visual, not a table.

☐ Draggable swipe comparison of the same view (two states, shared framing).
☐ Overlay difference view: landmarks of state A vs B, displacement vectors with labels.
☐ Per-metric trend charts (any metric, any number of snapshots), with band shading.
☐ Three-way compare (current + two snapshots) and comparison export (Markdown/CSV).
☐ Cross-analysis dashboard: all profiles/periods on one timeline.

---

## Phase 5 — AI depth

Goal: use the solid transport layer for more than single-shot chat.

☐ Streaming responses with cancellation.
☐ Per-metric "explain" batching with grounding that cites metric ids, deep-linked to their screens.
☐ Structured "next steps" that open the relevant tool (calibrate, re-place landmark, re-shoot).
☐ Retry/backoff and provider budget accounting.
☐ Evaluation harness for the feature-rating contract (fixtures, schema drift detection).

---

## Phase 6 — Hardening & refinement

☑ IndexedDB migration runner (schema v2, `meta` store, idempotent record migrations shared with import)
☑ Export compatibility: self-describing v2 format that still imports v1 files, reporting skipped records
☑ Safe merges: explicit import-conflict policy (`skip`/`replace`/`copy`), all-or-nothing writes, blob ownership
   guard on delete, settings carried in backups
◐ Cloud-readiness (architecture only): repositories/contracts in place; auth, storage namespacing and
   multi-owner merge remain deliberately undecided
☑ **Product polish (eighth pass)** — settings that wrote a value nothing read are wired or removed; photographs of
   an existing analysis can be added, replaced and removed in place, with what depends on them cleared and an undo
   that restores it; text meets WCAG AA on every surface in both themes (`tests/contrast.test.ts`); one type scale
   and one page frame; modals and the drawer trap focus; the command palette runs actions, not only navigation
☐ **Confidence display & image storage policy (deferred)** — `analysis.showConfidence` and `privacy.storeImages`
   were removed from `AppSettings` and Settings UI so no inert switch remains (`mergeSettings` drops legacy keys
   cleanly); re-introducing either waits on a product decision (what confidence would be shown, what storing images
   would change)
☑ **MediaPipe usage metrics** — `@mediapipe/tasks-vision` 1.x reports to Google while a detector is alive. Pinned to
   exactly 0.10.35, which does not (`tests/dependency-pin.test.ts`, `e2e/synthetic/third-party.e2e.ts`). An upgrade
   needs the benchmark again.
☑ **One answer per photograph** — the CPU delegate unless somebody chose the GPU; the delegate is recorded with every
   landmark set and shown in the Quality tab.
◐ **Scoring semantics** — [`docs/design/scoring-semantics.md`](../design/scoring-semantics.md).
   ☑ Engine 0.5.2, no score moved: one state and one sentence per input (`no-view` / `missing-landmark` / `unrated` /
   `not-scored` / …), pillars that list every input the profile asks for, model and photo coverage computed per
   layer, a "partial model" label under 80 % model coverage, custom metrics labelled "not scored", the photograph a
   value was measured on (decisions D1-A, D3-A, D6, D7).
   ☐ Rules that move scores, each waiting for a decision: `penalize` and a missing photograph (D2), confidence of
   adjusted landmarks (D5 — a plan with numeric-impact tests comes first), custom metrics in the score (D3-B),
   `estimated` / `out-of-range` (D4, with the visibility work).
   ☐ Honest headline beyond a label: a range (D1-B) or no headline below a minimum (D1-C).
☑ Durable autosave: one save queue, a write issued when the page is hidden, an unsaved-change journal replayed at
   start-up (`lib/autosave.ts`, `lib/persistence/journal.ts`).
☑ The journal copy is made when the change is made, one slot per tab: a page that dies without any event is covered.
☑ A live tab's journal slot is told from a dead tab's at start-up (a Web Lock held only while something is unsaved,
   `lib/persistence/presence.ts`), so a second tab does not announce a restored change that was never at risk.
   Without Web Locks: a wait of up to 2.5 s instead.
☐ Settings, scoring profiles and FaceGPT conversations under two tabs: written as they come, the last tab wins
   (`docs/saving-limits.md`, L10 — the complete list of what saving does and does not promise is that document).
☑ A landmark a person removed stays removed through *Detect* (`domain/landmarks/removal.ts`); *Put back*, *Place by
   hand*, *Allow detection*.
☑ The same analysis open in two tabs: the second save is refused instead of overwriting, both versions are kept,
   and the tab asks which to keep — both, the other one, or this one (`store/analysis.ts`, `SaveConflictNotice`,
   conditional write in the adapter). A tab with nothing unsaved follows the other tab. Nothing is merged field by
   field, and the app never chooses.
☑ The choice holds what is edited while it is carried out: "keep both" rewrites its copy with the newest queued
   state and closes only when nothing queued is missing from it (seventh pass, `tests/keep-both.test.ts`).
☑ An export writes pending changes first and says which analyses are not fully in the file (`beforeExport`,
   seventh pass).
☑ Re-running detection keeps what a person placed or corrected; a run replaces detector points only, and a result
   that arrives too late is discarded (`mergeDetection`, `detectionStillApplies`).
☐ The first automatic snapshot of a new analysis is taken before detection has delivered a point and records no score.
☐ Snapshots made before engine 0.5.2 keep a coverage figure counted differently; they are marked, not recomputed.
☐ Saved preferences for storage eviction: ask the browser for persistent storage (`navigator.storage.persist()`),
   sized in `docs/saving-limits.md` L6; waits for the owner.
☐ Settings, scoring profiles and conversations under two tabs (`docs/saving-limits.md` L10; sized, waits for the
   owner).
☐ Performance budget: virtualised metric lists, memoised computation, overlay diffing.
☐ Visual refinement pass: typography scale for overlays, motion (reduced-motion aware), focus rings,
   print/PDF layout with annotated figures.
☐ Accessibility: keyboard-only editing path, screen-reader summaries of metric tables, contrast audit.
☐ Diagnostics bundle (versions, engine, landmark counts, provider status) for bug reports.

---

## Ideas parking lot

◇ Absolute scale calibration from a printed reference or interpupillary distance (promoted to Phase 2 if a
  reliable landmark pair is confirmed).
◇ Session-level "undo history" persisted across reloads.
◇ Side-by-side front/profile linked cursor (hover a landmark in one view, highlight its counterpart).
◇ Import from external landmark formats (MediaPipe blendshapes, OpenFace CSVs) for repeatability studies.
◇ Guard-rails: automatic duplicate-landmark detection, impossible-geometry warnings (e.g. canthi crossing).
