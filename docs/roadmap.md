# FaceLab roadmap

Live document. It is a **direction, not a contract**: phases are ordered by dependency and value, and items
can move between phases when a better opportunity appears. Every item names the modules it touches so a
change stays modular.

- Audit behind the priorities: [`docs/audit.md`](./audit.md)
- Architectural rules that must survive any change: [`PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md)
- What was actually verified, per pass: [`docs/development-log.md`](./development-log.md)

Status legend: ☑ done · ◐ in progress · ☐ planned · ◇ stretch / idea

---

## Phase 0 — Foundation (complete)

☑ Deterministic measurement engine (51 landmarks, 91 metrics, evidence-tagged bands)
☑ Landmark editor with detection, manual placement, measurements, undo/redo
☑ Scoring profiles, reliability weighting, coverage and overrides
☑ Server-side AI transport with a grounded context and consent gate
☑ Local-first storage, export/report, compare, history, profiles, settings
☑ Persistence boundary + schema v2 migrations + ownership fields + portable backup v2
☑ 263 unit + SSR tests (incl. migration of a real v1 database), production build green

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
☐ **Mirror editing** — moving a landmark optionally moves its homologous partner about the estimated axis
   (next task; see `docs/PROJECT_STATE.md` §9).
☑ **Wheel zoom (cursor-anchored), drag-to-pan from empty canvas, double-click reset** — delivered with the
   clipboard/detection stabilisation pass, now backed by pure viewport maths (`domain/geometry/viewport.ts`)
   with bounded pan and constant-size markers at any zoom.
☐ **Pinch zoom**, fit-to-face shortcut and a keyboard shortcut overlay (`?`).
☑ **Landmark search & jump** — catalogue search with status filter; jump/centre is one action away.
☐ **Placement guidance** — the full catalogue description, region crop and "what it is used for" list while
   placing; confidence override per point.
☐ **Point locking** and multi-select (box select, group nudge).

### View-aware detection (design agreed with the owner first — `docs/audit.md`, notes of 2026-11-11)

Evidence from 35 rendered poses of one head scan: the mesh has no visibility data, hidden far-side points are written
as `detected`, yaw is under-read, and a true profile is not detected. Every item below changes which inputs exist and
therefore scores, so none of it starts without a decision.

☐ **Yaw from the canthal 3D vector** instead of the transformation-matrix decomposition; view suitability from it.
☐ **Pose-derived landmark state** — `visible`, `estimated`, `hidden`, with per-landmark thresholds. Hidden points are
   not emitted (they become "missing" and go to manual placement); estimated ones are labelled and down-weighted.
☐ **Near-side selection** for paired landmarks in three-quarter and side metrics (today: always the left one).
☐ **Which metrics a three-quarter view may feed** — the symmetry read-out is 0.24 % on a frontal render and 12.79 %
   on a 40° render of the same head.
☐ **Profile views** — MediaPipe finds no face at about ±80–90°. Keep manual placement first-class there, or evaluate
   another detector.
☐ **Role from the picture** — after detection, compare the measured yaw with the role chosen at import and say so
   when they disagree (import itself cannot infer the role).
☐ **Real-photograph validation set** — a few consented photographs with hand-placed reference landmarks. Accuracy on
   real images is unmeasured.

### Technical

☐ Editor state persistence (tool, layer toggles, zoom) per analysis, with an explicit reset.
◐ Interaction tests (headless browser) for drag → commit → undo → redo, measurement creation, guide toggles.
   A one-off headless Chromium run exists (2026-11-11: import, detection with the real model, drag, undo / redo,
   reload, every route, missing-model path). Its scripts are not committed and not part of `npm test`; turning it into
   a repeatable check means adding dev dependencies and deciding where the model and test images come from.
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
☐ **MediaPipe usage metrics** — `@mediapipe/tasks-vision` 1.x reports to Google while a detector is alive. Decide:
   pin 0.10.35 (tried in a scratch copy, works), block the request, or disclose and amend the privacy rule.
☐ **Scoring semantics** (each is a scoring rule): which weight an input carries in overall coverage, whether metrics of
   a view that was never imported count as missing in their pillar, a minimum coverage or interval for the headline
   score, whether custom metrics score, confidence of an adjusted landmark.
☐ Flush the pending autosave when the page is hidden (450 ms debounce today; an immediate reload drops the last edit).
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
