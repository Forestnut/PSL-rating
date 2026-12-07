# FaceLab — project guidelines

This document is the contract for how FaceLab is built. Read it before making a significant change, and update it
when an architectural decision changes. It describes *intent and rules*, not an inventory of finished features —
see `README.md` for the product tour, **`docs/roadmap.md` for direction and the next steps**, and `docs/README.md` for
a map of every other document (research, design papers, and the archived development log of the first passes).

---

## 1. What this is

FaceLab is a local-first facial anthropometry workbench: import photographs, place or detect landmarks, measure
geometry deterministically, score against declared assessment profiles, track change over time, and optionally ask a
language model to explain what the numbers mean.

**What it is not:** a medical device, a diagnostic tool, a health assessment, an attractiveness oracle, or a
statement about a person's worth. Every screen that shows a score must make that clear in context, not only in a
footer.

---

## 2. Non-negotiable rules

1. **Geometry is deterministic.** Every distance, angle, ratio and index is computed from coordinates by pure code in
   `packages/domain/src`. A language model never produces, adjusts, rounds or overrides a measurement or a score.
2. **Provenance is always visible.** A value is exactly one of: `measured` (deterministic geometry), `derived`
   (score from a declared profile), `manual` (human input/override) or `ai` (model output). Never blend them
   silently; overrides must be labelled where the number is shown, not only in a settings screen.
3. **No invented data.** If a landmark is missing, a metric reports *missing*, not a guess. If detection fails, the
   UI says so and offers manual placement. If no AI provider is configured, AI features explain what is missing
   instead of producing filler. Test fixtures are never shipped to the app.
4. **Reference bands are evidence-tagged.** Every band carries `established | contested | heuristic` plus an optional
   source and note, and the tag is rendered next to the value. A heuristic band may never be presented as a norm.
5. **Profiles are models, not standards.** "PSL" is one configurable assessment model reconstructed from publicly
   discussed criteria. There is no single authoritative algorithm; copies are the unit of customisation, and a
   snapshot stores the exact profile version used.
6. **No arbitrary code execution.** User formulas run in the typed expression language in `packages/domain/src/expression`
   (fixed function set, static type check, guarded division). Never `eval`, `new Function`, or a `mathjs`-style
   escape hatch.
7. **Privacy by architecture.** Images never leave the device unless the user enables remote vision *and* confirms
   per-provider consent. API keys live on the server (`apps/api/src/ai/vault.ts`) and the browser only receives a masked
   hint. Users can export everything and delete everything.
8. **Uncertainty is stated.** Low landmark reliability, poor image quality, contested evidence and profile choice are
   surfaced next to the numbers they affect.

---

## 3. Route map

| Route | Purpose |
| --- | --- |
| `/` | Dashboard: stat tiles, latest analysis, score trend, analysis grid, onboarding |
| `/new` | Image intake: staged blobs, roles, quality report, profile + reference setup |
| `/history` | Snapshot timeline and per-analysis progress charts |
| `/compare` | Two states (current or snapshot) side by side with metric deltas |
| `/facegpt` | Grounded chat over one analysis, saved conversations, model switching |
| `/library` | Custom metrics (expression DSL), metric catalogue, reference lines, saved prompts |
| `/profiles` | Scoring profiles: weights, curves, aggregation, trust, regions, scale |
| `/settings` | Providers + vault, task routing, defaults, privacy/export, detection, interface |
| `/analysis/[id]` | Overview: images, coverage, pillars, highlights, snapshots, danger zone |
| `/analysis/[id]/editor` | Landmark editor: detect, place, drag, measure, quality, undo/redo |
| `/analysis/[id]/harmony` | Front + side harmony, symmetry |
| `/analysis/[id]/angularity` | Mandible/chin/malar geometry with overlay construction |
| `/analysis/[id]/dimorphism` | Sex-typical trait positions against the selected presentation |
| `/analysis/[id]/features` | Observable feature ratings (manual + vision), evidence, notes |
| `/analysis/[id]/scoring` | Score explanation, pillar/region overrides, snapshots |
| `/analysis/[id]/ai` | Interpretations, task routing, stored model output |
| `/analysis/[id]/report` | Print/PDF-ready report, Markdown/CSV/JSON export |
| `/api/ai/*` | `apps/api` (NestJS, password-protected): providers, keys, models, chat, interpret, features |

Navigation is code-driven in `apps/web/src/components/layout/navigation.ts`. Adding a page means adding a route in `apps/web/src/router.tsx` and an entry there, so the
sidebar, command palette and mobile nav stay in sync.

---

## 4. Architecture & dependency direction

```
packages/domain/src      pure TypeScript. No React, no browser APIs, no fetch, no imports from above.
                         Imported as `@facelab/domain/<module>`.
apps/web/src/lib         browser infrastructure: `persistence/` (repositories + migrations), image decoding,
                         detection, settings, export.
apps/web/src/store       zustand stores (UI, settings, analysis). Single write path for analyses.
apps/web/src/ai          provider catalogue + browser transport for /api/ai.
apps/web/src/hooks       reusable React reads over stores/domain (useAnalysisData, useAI).
apps/web/src/components  presentational + interaction components, grouped by product area.
apps/web/src/pages       one component per screen; apps/web/src/router.tsx maps addresses to them.
apps/api/src/ai          the API (NestJS): credential vault, provider transport, prompts, host allowlist.
packages/ai/src          provider catalogue and request contracts shared by web and api.
```

Rules:

- **Domain is pure.** It may import nothing from `apps/web/src/lib`, `apps/web/src/store`, `apps/web/src/components`, `apps/web/src/pages` or `apps/api`.
  It is the only place measurement, scoring and expression evaluation logic may live.
- **Metric definitions are data, never UI.** A metric exists once in `packages/domain/src/metrics/*` and is drawn through the
  registry. The UI must not hardcode a label, formula or band.
- **One write path for analyses.** All mutations go through `useAnalysisStore.patch`, which updates `updatedAt`,
  keeps the library index coherent and schedules persistence. Direct store writes bypass provenance and autosave —
  don't add them.
- **Components stay small.** A page composes; it does not compute. If a component passes ~300 lines, extract the
  panel, the row or the state hook.
- **Persistence is a boundary, not a detail.** Nothing outside `apps/web/src/lib/persistence` may reference `indexedDB`,
  `openDB` or an object-store name. Pages call `repositories.*` (or the named bindings in `persistence/index.ts`);
  they never assume a local database. See §8.
- **Server code never leaks.** Vault, transport and prompts live in `apps/api`; the web app reaches them only over
  HTTP. Prompts belong on the server so they can be tightened without shipping a client bundle.
- **No cycles.** `domain → lib → store → hooks → components → app`. If you need the reverse, pass props or use a
  store selector.

---

## 5. Measurement pipeline

```
File → decode (createImageBitmap) → quality report (pixels + landmarks) → storage blob (downscaled)
     → landmarks (MediaPipe or manual) → LandmarkSet per view
     → LandmarkResolver (confidence-weighted access, missing-core tracking)
     → MetricDef.compute(resolver) → MetricResult (value, score, reliability, provenance, reference)
     → ScoringEngine (profile) → ScoreReport (pillars, regions, layers, coverage, explanation)
     → AnalysisSnapshot (immutable) → history / compare / report
```

Conventions that must not drift:

- Image pixel coordinates, origin top-left. Angles are interior degrees 0–180; signed angles state their axis.
- Front views use an estimated facial axis (pupil/zygion midline); profile views use the Frankfurt horizontal
  (tragion → orbitale). A metric must not mix the two frames.
- Profile-only landmarks are marked `manualOnly` where no frontal mesh can observe them. Never synthesise them.
- Reliability combines landmark confidence, view suitability and (for scores) profile trust weights.
- A view is recommended only from a **measured** yaw. Without landmarks there is no recommendation (`suggestView`
  returns `null`); import hands out roles in a fixed order (`assignRole`) and the user confirms them.
- A metric with no reference band produces a value and no score — that is valid and must render as such.
- Additions to the pipeline require a unit test with known geometry (see `tests/fixtures.ts`).

### 5.1 Overlay & guide contract

- `domain/metrics/overlay.ts` is the **single drawing vocabulary**: `point`, `segment` (optional `arrow`), `line`,
  `arc` (optional `radius`) and `label` (optional `align`, `boxed`). Any primitive may carry a `label`, and the
  renderer must draw it. Pages must not draw ad-hoc SVG geometry of their own.
- `components/analysis/ImageWithOverlay.tsx` is the only renderer. It compensates marker and text sizes by the
  fitted display scale so a dot stays ~5 px and a label ~11 px on screen at any image resolution, draws labels
  on a dark chip, and renders an arc as the **minor** arc with the value at the bisector. Arrowheads come from
  per-tone markers sized in screen pixels.
- `domain/analysis/measurements.ts#measurementOverlay` is the **only** place a measurement becomes geometry. The
  editor and every preview call it, so a value drawn on the canvas cannot disagree with the side panel.
- `domain/analysis/guides.ts` holds the structural guides (thirds, fifths, symmetry axis, interpupillary line,
  profile planes). A guide is pure: `(resolver, width, height) → { primitives, missing, caption, values }`.
  It reports the landmarks it is waiting for instead of drawing a partial construction, and must be
  deterministic for identical input.
- Guides and metric overlays must not read the store or hold React state. If a guide needs new data, extend
  `LandmarkResolver`, never the component.

### 5.1b Editor interaction contract

- **The viewport never touches data.** Zoom/pan live in `domain/geometry/viewport.ts` as pure functions;
  landmarks stay in image pixels and measurements are computed from them, so a value cannot depend on how the
  picture is displayed. Pan is bounded so the photograph cannot be lost; a new photograph resets the view.
- **Precision aids are explicit.** Snapping (`domain/geometry/snapping.ts`) pulls a dragged point onto the symmetry
  axis or a neighbour's vertical/horizontal within a *screen-space* tolerance (converted through the live viewport,
  so 7 px feels like 7 px at any zoom). It reports what it did, draws the alignment with ordinary overlay
  primitives, and is disabled while Alt is held — never a silent correction.
- **Snapping contexts come from committed geometry.** Never estimate the axis from a resolver that includes the point
  being dragged: that is a feedback loop.
- **The loupe is a sample of the photograph, not a second renderer.** A background-image inset cannot desynchronise
  from the image; it is hidden when the image is rotated (a rotated sample would lie about orientation).
- **Selection is a first-class state**: the selected landmark drives the loupe, the nudge controls and the
  centre-on-point action. Provenance is visible: `detected` vs `manual`/`adjusted`/`custom` use different tones.
- **No new permanent toolbar buttons.** Measurement tools live in their panel; contextual hints appear on the canvas;
  diagnostics hide behind a disclosure.
- **The overlay takes pointer input only where somebody listens.** `ImageWithOverlay` is `pointer-events: auto` when it
  is given `onSurfacePointerDown` (the editor canvas) and transparent to the pointer everywhere else. A click on the
  photograph has the meaning of the active tool (deselect, place, add); a drag pans; **a click beside the photograph is
  never a tool click**, so no landmark can be created outside the picture. This is covered in a browser
  (`apps/web/e2e/synthetic/editor.e2e.ts`, `redetect.e2e.ts`) because it cannot be seen in a pure function: until 2026-11-12
  the overlay let every event through and placing a landmark by hand did not work at all.
- **Detect replaces detector output only** (`mergeDetection` in `lib/detection.ts`). Points with source `manual`,
  `adjusted`, `custom`, `template` — and any point filed under a custom landmark definition, and any source this
  version does not know — keep coordinates, confidence and source, also when the detector has a position for the same
  landmark. Detector points the new run no longer produces are removed. The run is one undo step back to exactly the
  previous set.
- **A landmark a person removed stays removed** (`domain/landmarks/removal.ts`). "No point" used to mean both
  "nobody placed it" and "somebody deleted it", and the next *Detect* put a deleted detector point straight back.
  Removing a catalogue landmark now writes a record into the set (`LandmarkSet.removed[id] = { at, point }`, the
  point as it was), and `mergeDetection` leaves every recorded landmark out — whatever its source was — and says how
  many (`withheld`). **Only a person ends a removal:** by placing the landmark (by hand, guided placement, a
  template), by *Put back* (the point returns exactly as it was removed), by *Allow detection* (the record is
  dropped and the next run may fill it), or by undoing the removal. The record is part of the set, so undo / redo,
  saving, the journal, snapshots, duplicates and backups carry it without code of their own; it changes no
  measurement and no score. Removing a custom landmark deletes point and definition and records nothing. Placing or
  removing a catalogue landmark goes through the functions in that file — a bare assignment to `set.points[id]` or a
  `delete` breaks the invariant that a landmark with a point is not listed as removed.
  `migrateAnalysis` drops a record that is not of that shape (a hand-edited backup), entry by entry. Automatic
  detection when an analysis is first opened does not run on a view that has removals: it has been worked on.
- **A result belongs to the photograph the run was started on.** It is written only if `detectionStillApplies`: the
  same analysis is open and the same image is still filed under that view; otherwise it is discarded and the user is
  told. The undo step is filed only when the view the run was started on is still the one on screen — a step filed
  under another view would write one view's landmarks into the other on Ctrl+Z.
- **The editor fits the window on wide screens.** Its height is the viewport minus the top bar and the side panel
  scrolls on its own; the canvas is never sized by the length of a panel.

### 5.2 Browser capabilities and failure surfaces

- Anything optional must degrade instead of throwing: clipboard, detection, WASM, GPU delegates.
  `lib/clipboard.ts` always resolves to a result object; a blocked write falls back to `execCommand` and then
  to a dialog with the value selected. Never call `navigator.clipboard` directly from a component.
- Detection failures are **typed** (`DetectionError` with `invalid-input | unsupported-environment | wasm-load |
  model-load | inference | no-face`). Every error carries a diagnostics snapshot and an actionable hint; the UI
  shows the message and offers a copyable report. Never swallow a detector error or retry silently forever.
- Detection input is normalised to a canvas (≤1024 px edge) and calls are **serialised**: MediaPipe tasks are not
  re-entrant and `ImageBitmap` support varies between browser/WASM combinations.
- The detector is probed before use: a missing local model asset is skipped instead of producing a noisy failure.
  Probe results expire so a model added at runtime is picked up. Model URLs are tried **in order**; a later URL (the
  CDN) is contacted only when the earlier one is missing or fails to load.
- The WASM runtime's stderr is routed by the severity prefix the runtime itself wrote (`lib/detectionLog.ts`):
  informational lines to `console.info`, warnings to `console.warn`, anything else — including a line that is not
  recognised — stays an error. Never silence the runtime, never downgrade an unknown line, keep the lines for the
  diagnostics report, and do not replace `console.error` outside the routing window.
- **The CPU is the default delegate**; the GPU is a choice made in Settings → Detection. The CPU gives the same
  landmarks on every device, the GPU does not (`docs/research/mediapipe-benchmark.md` §4). With the CPU requested no GPU
  instance is created; with the GPU requested it is tried first and the CPU answers when it fails.
- **The delegate that produced a landmark set is stored with it** (`LandmarkSet.detection.delegate`, and
  `requestedDelegate`) and shown in the editor's Quality tab. Records without it read "delegate not recorded" — never
  guess one.
- **A default is never mistaken for a choice.** The settings blob is written whole, so a stored value that equals an
  old default says nothing. A stored delegate counts only together with `detection.delegateChosen`, which the
  Settings control writes. Apply the same pattern before changing any other default.
- A GPU delegate that failed while the CPU delegate answered is not tried again until the detector is reset, and the
  result says which delegate ran.
- Image bitmaps are closed on every path, including failures.

---

## 6. Scoring rules

- The engine contains **no profile-specific logic**. A profile is a serialisable object: scale, curve, aggregation,
  category weights, metric weights, trust weights, missing-data policy, region layer, layer blend.
- Scores are 0–100 internally; the display scale is a projection (`min`, `max`, `decimals`, `suffix`, `label`).
- Falloff outside a band is smooth so a value barely outside cannot collapse to zero. Built-in profiles use the `smooth` curve (engine 0.7.0): 100 only at the centre of the reference, 90 at its edges. Older analyses keep the plateau (`gaussian`) curve of their frozen profile.
- Missing inputs follow the profile policy: `renormalize` (default) or `penalize` with an explicit penalty value.
- Manual pillar/region overrides replace the computed value and must be labelled `manual` everywhere.
- Every report exposes `explanation[]`: a step-by-step trail produced by the engine, not prose written afterwards.
- `ScoreReport.missing` holds **one row per absent input** (`kind` + `id`); `usedBy` names every pillar and region
  that waits for it. The engine never lists an input per place and never truncates the list. A view that shows only
  part of it says how many rows it left out. Rows are keyed by `kind:id`, and a label shared by two different inputs
  is shown with its id.
- The engine version is read from `ENGINE_VERSION`; never type it as a literal in a page or an export.
- Changing a profile after the fact must never rewrite history: use snapshots, which clone the profile.

Since engine 0.5.2 (`docs/design/scoring-semantics.md` says which decisions are built and which are open):

- **Every input is in exactly one state** (`InputState`: `measured`, `overridden`, `rated`, `missing-landmark`,
  `no-view`, `unrated`, `not-scored`) and has one sentence that says why. The engine writes the sentence; pages, the AI
  grounding and the exports print it. A screen never words a reason of its own, and never tells a missing photograph
  from a missing point by parsing text — it reads `state`.
- **What a pillar lists and what it aggregates are two sets.** It lists every metric of its category. It aggregates
  only those that were evaluated, in the order 0.5.1 did. Moving an input from one set to the other moves scores under
  `penalize`; that is decision D2, and it is not made.
- **Coverage is two figures**, each computed per layer with that layer's weights and blended like the score:
  `coverage` (model coverage — how much of the scoring model was evaluated) and `photoCoverage` (the same without the
  inputs that wait for a photograph). `coverage` meant something else before 0.5.2: never compare or average a figure
  across that line; `hasModelCoverage` says which side a stored report is on.
- **`partial` is a label.** It is set when a score exists and model coverage is under `PARTIAL_MODEL_THRESHOLD`. No
  number may depend on it and no score is withheld because of it.
- **Custom metrics are not scored**, and every place that shows one says so (`ScoreReport.notScored`).
- **A result keeps the photograph it was measured on** (`MetricResult.sourceView`) when that is not the view it is
  filed under.
- **`tests/score-golden.test.ts` is the guard for "no score moved".** It compares 216 scenarios with a record made by
  engine 0.5.1. A change that makes it fail either has a defect or is a scoring rule: a rule needs the owner's
  decision, a new engine version and a golden file of its own. `tests/golden/scores-0.5.1.json` is a record and is
  never regenerated from a later engine.

---

## 7. AI rules

- Providers are pluggable: Ollama, OpenAI, Anthropic, Mistral, any OpenAI-compatible endpoint, plus an explicitly
  labelled offline demo. Capability and locality are declared in `packages/ai/src/catalog.ts`.
- Credentials are resolved server-side (`apps/api/src/ai/vault.ts`), env vars first, then `.facelab/keys.json` (0600,
  git-ignored). The browser receives `hasKey`, a masked hint and the source only.
- Each task (`vision`, `interpretation`, `facegpt`, `recommendation`, `landmark`) can be routed to its own
  provider/model. "Auto" resolves to the first configured provider.
- Prompts live in `apps/api/src/ai/prompts.ts` and always include house rules: do not recompute, do not diagnose, do not
  invent, state evidence levels, state uncertainty.
- Remote providers require `settings.ai.consentExternalImages` for any image payload. Local providers are exempt.
  The consent gate is enforced on the server as well as in the UI.
- AI outputs are stored with `provider`, `model`, `at`, `durationMs` and a fingerprint of the inputs. They are
  rendered in the AI colour with an `ai` provenance badge and can always be deleted.
- Never make a feature depend on an AI provider to be usable. Explanations are additive.

---

## 8. Data & privacy

### 8.1 Local-first, cloud-ready

The product is private today (one owner, one browser) and must be able to become a multi-user service later
**without rewriting the analysis engine**. The rule is: *boundaries now, infrastructure later.*

What exists now:

- IndexedDB database `facelab` at **schema v2**, stores: `images`, `analyses`, `profiles`, `settings`, `chats`,
  `prompts`, `meta`. `meta.schema` records the version, the migration time and any rows a migration could not read.
- `apps/web/src/lib/persistence/` owns the only adapter (`indexeddb.ts`), the contracts (`types.ts`) and the pure record
  migrations (`migrations.ts`). A cloud adapter implements `Repositories`; no page, store or domain module changes.
- Records carry their own identity and access boundary: `Analysis.ownerId`, `visibility` (`private` | `shared`) and
  a record-level `schemaVersion`, so a record is meaningful outside this database.
- Settings are scoped: `app` (installation-wide: provider bindings, density) versus `user` (namespaced
  `user:<ownerId>:<key>`), so accounts can later carry their own preferences without a migration.
- The **portable export** is self-describing (`format: "facelab.backup"`, `version`, `schemaVersion`, `engineVersion`,
  `owner`, `counts`) and versioned independently of the database. Import accepts every historical layout, migrates
  record by record, and reports what it skipped instead of failing the whole file.

Rules:

- **Never edit an applied migration.** Add the next one; bump `DATABASE_SCHEMA_VERSION`; keep migrations idempotent
  and test them against a real (fake-indexeddb) v1 database.
- **Every persisted shape has one migration entry point.** The IndexedDB upgrade and the portable import must use
  the same function (`migrateAnalysis`, `migrateSetting`, `migrateChat`, `migratePrompt`).
- **Ownership is not inferable from the UI.** Write `ownerId` into the record; do not derive it per screen.
- **Imports must be reversible in intent.** `importAll` validates and decodes the whole payload *before* opening the
  write transaction, never performs non-database work inside it, and resolves id collisions through an explicit
  policy (`skip` default, `replace`, `copy`). A failure rolls the transaction back and says so.
- **A blob belongs to exactly one analysis.** Duplicating an analysis copies its blobs; deleting one deletes a blob
  only when no other analysis references it. Shared blobs are how photographs silently disappear.
- **Nothing is dropped silently.** Export reports unreadable records in `skipped`; import reports skipped records,
  conflicts, copied ids and foreign owners; the UI surfaces both.
- **Settings storage is a decision, not an accident.** The app-wide settings blob is read synchronously during
  hydration, so it lives in `localStorage`; the IndexedDB `settings` store is reserved for scoped user preferences.
  Backups carry the blob explicitly (`settingsToRecords`/`settingsFromRecords`) and only a `replace` import restores
  it.
- **Analyses are written through one path.** Every mutation goes through `patch`; `patch` hands the new state to
  the save queue (`lib/autosave.ts`), and only the queue calls the repository. The queue keeps unsaved state per
  analysis, writes one record at a time, reports `unsaved` until the *newest* state is stored, and never postpones a
  write for more than two seconds. Do not call `saveAnalysis` for an existing analysis from a page or a component,
  and do not add a second timer.
- **The last change survives the page — also a page that is not told it is going away.** Every change is copied to
  the journal (`lib/persistence/journal.ts`, `localStorage`, no images, no snapshot history) **before `patch`
  returns**: the save queue journals on change (`journal.onChange`, guarantee 10 in `lib/autosave.ts`). The quiet
  period only delays the IndexedDB write. A page can die without `visibilitychange`, `pagehide` or `beforeunload` — a
  crashed or killed renderer, a discarded tab — so nothing that keeps a change safe may depend on those events;
  they only bring the store write forward (issued in the same task when the page is hidden, and already at
  `beforeunload` while something is unsaved; that listener exists only then, because a permanent one would keep the
  page out of the back/forward cache). When the journal cannot take the copy (storage blocked or full) the store
  write is issued at once instead of after the quiet period. A journal entry is removed when the store confirms the
  write; otherwise the next start applies it — only if the record still exists and is still a state the change was
  made from (see the next rule). **The journal is what makes this hold, not the write:** a conditional write has to
  read before it puts, and in Chromium a write issued while the page is being hidden then does not complete (0 of 24
  in the probe of 2026-11-12; every one came back through the journal). Do not remove the journal because a test
  passed without it, and do not move the copy back to the page-hide handler.
  - **One journal slot per analysis and page session** (`facelab.unsaved.v2:<analysis>~<session>`). `localStorage` is
    shared by every tab; with one slot per analysis a second tab's copy replaced the first's. A session writes and
    clears only its own slot; start-up reads all of them, newest change first, and still reads the single slot of
    earlier builds (`facelab.unsaved.v1:<analysis>`).
  - A tab that starts can meet the slot of a tab that is alive and about to save. It stores that state under the
    write id its tab gave it; the store registers every journaled state as the tab's own (`issued`), so the tab's
    own write is not a conflict. Keep both halves.
  - **What this does not promise:** a browser that crashes, or a machine that loses power, before the browser has put
    on disk what `localStorage.setItem` accepted. No web API closes that window. Do not write "never loses data".
- **A write never replaces a version its tab has not seen.** Two tabs can hold the same analysis. Every stored write
  carries an id (`Analysis.writeId`, plus a count in `Analysis.revision`); id and edit time name one stored state
  (`writeToken`). A tab remembers the stored states its copy was made from — the record it read, then its own
  writes — and `AnalysisRepository.save(analysis, { expect })` reads, checks and puts in **one** readwrite
  transaction: if the stored record is none of them, nothing is written and the adapter answers `conflict`. Storage
  decides; `BroadcastChannel` notices between tabs (`lib/tab-notices.ts`) only let a tab find out sooner and may be
  late or missing. **No clock is compared to decide which tab is newer**, in a write or in journal recovery.
  - A refused change stays in its tab, stays in the journal (every further edit of it is journaled as well), and is shown in the notice under the
    top bar (`SaveConflictNotice`) until a person chooses: keep both (this tab's version becomes a new analysis with
    its own image copies), use the other version, or overwrite with this one. The two choices that discard a version
    ask once more. **The app never chooses**, and never retries a refused write on its own.
  - A tab with nothing unsaved follows the stored version (on a notice, and whenever it becomes visible again). It
    then raises `replacedFromStorage`; a screen that keeps a history of the open analysis of its own — the editor's
    undo steps — must drop it, because applying such a step would put the earlier version back over the other tab's
    work.
  - An analysis deleted in another tab is never written back by a pending change. Restoring it is an explicit
    choice and restores the record without its photographs.
  - A journal entry carries the same guard (`expect`, `writeId`). At start-up it is applied only while the stored
    record is one of the states it expects; otherwise it is kept and offered as a conflict.
  - New code that stores an existing analysis must go through the queue, which supplies `expect`. A call to
    `saveAnalysis` without `expect` is unconditional and is correct only for a record nobody else can hold: a new id.
- **Storage changed behind the store goes through the store.** Deleting an analysis discards its pending save first;
  "delete all local data" and a backup import use `wipeLocalData` / `beforeStorageChange` + `afterStorageChange`, so
  a pending save cannot write a deleted or replaced record back. `beforeStorageChange` throws while a change is left
  that is not stored — an unsettled conflict or a failed write — because the import would drop it unasked. Both paths
  tell other tabs, which follow or raise a conflict like after any other write.
- **Do not add cloud services, auth, payments or an API surface until the core product is finished.** The point of
  the boundary is that adding them later is a new adapter plus an auth gate, not a refactor.

Deliberately **not** decided yet (do not invent semantics): merging two workspaces, re-owning imported analyses,
fine-grained per-analysis sharing, image lifecycle in object storage, and merging two versions of one analysis. Two
tabs are *detected* (rule above) and a person picks a version; nothing is merged field by field.

### 8.2 Privacy defaults

- Images are stored as blobs (long edge downscaled) and exposed only through cached object URLs — there is no
  public URL for a face photo.
- Deleting an analysis cascades to its blobs. "Delete all local data" clears every store and the settings key.
- Retention (`settings.privacy.retentionDays`) prunes untouched analyses at hydrate time and says so in the UI.
- Nothing is uploaded by the measurement or detection pipeline. Only vision features can send an image, only through
  a route handler, and only with the explicit consent toggle.
- Detection never leaves the device: photographs and landmarks are processed in the browser, and the model file is
  downloaded once and cached.
- Analytics, telemetry and third-party scripts are absent by design. Do not add them.
- **The MediaPipe runtime is pinned to exactly `0.10.35`** (decided 2026-11-12; `package.json` has no caret).
  `@mediapipe/tasks-vision` 1.x reports usage metrics to Google from every task instance — `POST
  https://odml.pa.googleapis.com/v1/log` a minute after a detector is created and when it is closed: library version,
  task type, counts and timings; no image, no landmark — and its public API has no switch for it. 0.10.35 is the last
  release without that logger. In the benchmark it returned bit-identical landmarks and was not slower
  (`docs/research/mediapipe-benchmark.md`), so nothing was given up for it.
  - What supports "sends nothing": the 0.10.35 code does not contain the endpoint; two benchmark runs watched an idle
    detector for 130 s per configuration and the browser suite watches for 80 s and across leaving the page — no
    request to any foreign host. That is evidence for the paths that were exercised, not a proof for every path.
  - Guards: `tests/dependency-pin.test.ts` (exact version in `package.json` and the lockfile, installed release,
    served WASM files identical to the installed ones) and `apps/web/e2e/synthetic/third-party.e2e.ts`.
  - Moving to another release is a decision, not a routine upgrade: run
    `FACELAB_BENCH_VERSIONS=<new>,0.10.35 pnpm bench:mediapipe`, read its network and output sections, and only then
    change the pin and both guards together. Never loosen a guard to make an upgrade pass.
- **Check what a dependency sends before upgrading it.** `apps/web/e2e/synthetic/third-party.e2e.ts` fails on any host the app
  contacts that it does not know; run it after every upgrade. Versions of anything that runs in the browser next to
  a photograph are pinned exactly — no caret.

---

## 9. Design system

- Premium, dense, analytical. Data first; decoration never competes with numbers.
- Semantic CSS-variable tokens only (`bg-panel`, `text-muted`, `border-line`, …). No raw hex in components except
  image-processing overlays. No gradient text, no glassmorphism cards, no decorative blobs.
- Provenance is the visual identity: `measured` cyan, `manual` violet, `ai` amber; good/warn/bad for outcomes.
- Typography: Inter for UI, JetBrains Mono via `numeric` for every number, `micro-label` for section eyebrows.
- Reuse primitives in `apps/web/src/components/ui` (`Button`, `Indicators`, `Surfaces`, `Controls`, `Overlay`, `DataViz`).
  A new visual pattern should become a primitive before it is used twice.
- Every interactive element needs a keyboard path and an `aria-label`. Contrast must hold at the darkest surfaces.
- English UI, standard anthropometric terminology (`bizygomatic`, `exocanthion`, `pogonion`, …); explain jargon in
  the metric detail panel.
- Plain words for a non-technical reader: short sentences, no jargon on the main screens. Jargon moves into a
  collapsed "Advanced" section; it is not deleted. Use: "pillar" → "category", "engine" → "scoring method",
  "aggregation" → "how the number is combined", "landmark id" → "point name", "base URL" / "bearer token" →
  "server address" / "access key", environment variable names never in the UI, "inference" → "analysis".
  The full word list comes with the screen rewrites (plan-final P4).
- Pickers are components, not browser defaults: `FileInput` for files, `Select` for lists. A raw
  `<input type="file">` or `<select>` outside `components/ui/Controls.tsx` fails `tests/controls.test.tsx`.

---

## 10. Code conventions

- TypeScript strict; no `any` in application code (vendor boundaries may use `unknown` + narrowing).
- Files export named symbols; default exports only for pages (`apps/web/src/pages`), which the router loads lazily.
- Prefer pure functions in domain and hooks over class state in components.
- Comments explain *why* (rules, invariants, physical meaning), never *what* the next line does.
- Keep ≲300 lines per component file; extract sub-panels instead of nesting further.
- Never duplicate a landmark id, metric id, band or provider label — import it.
- Commit in logical units with English messages: `feat(editor): …`, `fix(scoring): …`, `docs: …`, `test: …`.

---

## 11. Testing & verification

- `pnpm typecheck` must be clean.
- `pnpm test` (vitest, node environment) covers geometry, viewport maths, metrics, expression DSL, scoring, image
  quality, AI prompt parsing, grounding and exports, record/database migrations (via fake-indexeddb), portable
  import round-trips, the save queue, the unsaved-change journal and its recovery, geometry guides (thirds, fifths, symmetry axis, eye line, profile planes),
  annotated measurement overlays, plus server-render smoke tests for the metric table, explorer, charts,
  indicator primitives, feature card, measurement panel, overlay renderer (labels, arcs, arrowheads) and
  landmark panel (real, empty and null inputs). Add a test with every new metric or engine rule; use `tests/fixtures.ts` synthetic
  geometry so assertions are exact.
- `pnpm build` must succeed before a change is considered done.
- Manual checklist for UI changes: dashboard, new analysis, editor (drag/pick/undo/quality), each analysis section,
  compare two snapshots, export JSON/CSV/Markdown, print report, settings round-trip, empty states, and a reload to
  prove persistence.
- **The browser suite lives in `apps/web/e2e/` and is separate from `pnpm test`.** `pnpm test:e2e` builds the app, starts it
  and drives it in Chrome with the real `face_landmarker.task`: import, detection in three views, a landmark drag with
  undo / redo, autosave across reload / navigation / tab close, two tabs on one analysis, the Scoring page, the
  missing-model path, every route, the hosts the app contacts, and every view at phone widths under emulated touch.
  Run it for any change to the editor, the store, detection, routing or layout.
  `apps/web/e2e/README.md` describes what it needs (a browser; the model; nothing else is committed).
- **Synthetic is not validation.** The suite's images are renders of one 3D head scan. A pass means the pipeline
  *runs*. Accuracy is said only from hand-placed reference landmarks on real photographs kept outside the
  repository: `pnpm eval:muct` (the MUCT database, measured once — `docs/research/real-photo-evaluation.md`; **not to be
  run again while its terms for this project are unresolved**) and `pnpm test:photos` (photographs you supply).
  Each says something about its photographs and nothing beyond them.
  Every claim states what it rests on, and names what was not measured: at the time of writing, head turns beyond
  about 20°, real occlusion, photographs taken outside a studio, differences by age or skin tone, and every landmark
  the dataset has no reference for.
- **A dataset of faces stays outside the repository — all of it.** No photograph, no coordinate, no per-photograph
  result, no picture drawn from one; not in a commit, not in a fixture, not in a document. The harness reads a
  dataset from a directory named by an environment variable and writes under `apps/web/e2e/.artifacts/`. What is committed is
  the format reader, the arithmetic, and aggregate figures over hundreds of photographs. A dataset's terms are
  recorded as its authors state them (`docs/research/real-photo-evaluation.md` §1) before it is used, and "found on a mirror"
  is not a licence.
- **An experiment reports; it does not gate.** `pnpm exp:visibility` and `pnpm bench:mediapipe` measure
  something on the synthetic subject and write a report. Nothing passes or fails on the outcome — on how large an
  error or a rate turned out — and nothing under `src/` reads their figures. What is to be compared is written down
  before the first run, and committed before it where the order matters (the protocol of
  `docs/research/pose-calibration.md`); anything added after results were seen is named as such in the write-up, and a
  threshold picked from the results is called what it is: fitted to one head.
  *One thing an experiment may fail on:* not reproducing its own committed record. The pose calibration compares a
  fresh run with `apps/web/e2e/visibility/pose-calibration.record.json` and fails when, with the same library version, model
  file, delegate and render revision, a reading moved by more than a tolerance fixed in advance. That says the
  readings changed — which someone has to notice — and nothing about whether they are good. The record is replaced
  on purpose only (`FACELAB_POSE_RECORD=write`), and the published tables are recomputed from it by a unit test.
- **Nothing private or large is committed:** no photograph, no model file, no head scan, no render, no report.
  Fixtures are fetched on demand into `apps/web/e2e/.cache`, checked against a pinned SHA-256, and ignored by git.
  *The one result file that is committed* is that record: 211 kB of numbers — per rendered pose the angles applied,
  whether a face was found, the detector's transformation matrix and six angles read from it. No picture, no
  landmark position, nothing from a photograph.
- **The `data-*` attributes the specs use are a contract** (`data-testid`, `data-point-id`, `data-detection`,
  `data-state`, `data-role`, `data-input`; listed in `apps/web/e2e/README.md`). Renaming or removing one is a breaking change
  for the suite; change both in the same commit. Specs never select by class name or DOM position.
- **No retries, no fixed sleeps as synchronisation.** A browser test that fails intermittently is reporting
  something. Wait for a state the app publishes.
- **Third-party requests are a test subject.** The harness refuses every request to a foreign host and records it;
  `third-party.e2e.ts` fails on a host it does not know. Run it after every dependency upgrade.
- Clipboard and detection fallbacks are unit-tested at the contract level (`tests/clipboard.test.ts`,
  `tests/detection.test.ts`, `tests/detection-runtime.test.ts`). The runtime in those tests is a stand-in.
- There is **no DOM test environment** in the unit suite: components are rendered to a string on the server
  (`render.test.tsx`, `coverage-summary.test.tsx`, `save-conflict-notice.test.tsx`), which covers what they show and
  not what happens when they are used. Editor maths is covered by pure-function tests (`viewport.test.ts`,
  `snapping.test.ts`, `invariance.test.ts`); pointer interaction by the browser suite (`editor.e2e.ts`,
  `redetect.e2e.ts`: placing, dragging, deleting, undo, the guided queue) — loupe, snapping indicator, touch and
  keyboard nudging are still unexercised.
- **Layout is checked at one phone width, on one page.** `scoring.e2e.ts` asserts that the Scoring page is no wider
  than a 390 px screen and that no reason in the missing-input list is cut. No other page has such a check; at 320 and
  360 px the report, comparison and profile pages are wider than the screen (§15).
- The suite runs in Chromium with software WebGL unless told otherwise. A real GPU delegate failure, timings on real
  hardware, touch input and browsers other than Chromium remain unverified. There is no CI: the suites run when a
  person or an agent runs them.
- The model CDN fallback is simulated by the harness (refused or served locally); it has never been observed
  succeeding against the real host from the development sandbox.

---

## 12. Adding a metric

1. Add a `MetricDef` in the appropriate `packages/domain/src/metrics/*.ts` file (`extensions.ts` holds the additional
   harmony/profile/regional-symmetry definitions that do not belong to the original core modules): stable `id`, label, abbreviation, category,
   group, views, unit, formula string, description, low/typical/high interpretation, `evidence`, `source`,
   `sources` (landmark ids), optional `reference`, default weight, `compute`, optional `overlay`.
2. Declare a reference band only with an honest evidence tag; if the literature does not agree, say `contested`, and
   if it is FaceLab's own modelling, say `heuristic` with a note.
3. Register it (every category module is aggregated in `registry.ts`; `EXTRA_METRICS` is already included).
4. Add a geometry test asserting the value on the fixture and, where relevant, a missing-landmark case.
5. If it belongs in a curated section, add it to `METRIC_COLLECTIONS`.
6. Check the UI needs no change: tables, overlays, scoring and the report all read the registry.

---

## 13. Adding an AI provider

1. Add a `ProviderDefinition` to `packages/ai/src/catalog.ts` (kind, base URL, key requirement, locality, vision models,
   suggestions, docs).
2. Extend `resolveCredentials` + env maps in `apps/api/src/ai/vault.ts` if it needs a key or base URL.
3. If its host is new, it is allowed automatically once it is a `defaultBaseUrl` in the catalogue.
4. Implement a transport branch in `apps/api/src/ai/providers.ts` (normalise to `ChatResult`; throw `ProviderError` with
   a useful message and upstream detail).
5. Support `listModels` when the API allows it; otherwise fall back to the catalogue.
5. Add the provider to the settings UI only through the catalogue — never hardcode labels there.

---

## 14. Definition of done

- Typecheck, tests and production build pass.
- Domain changes have tests; UI changes were exercised manually and the checklist above was followed. Changes to the
  editor, the store, detection or routing also pass `pnpm test:e2e` where a browser is available — and the commit
  says whether it was run.
- Provenance, evidence and uncertainty are visible where the new value appears.
- Empty, error and missing-data states exist and explain themselves.
- No placeholder text, no fake numbers, no "coming soon" dressed as functionality.
- Every new overlay primitive carries a label where a number is drawn, and the label is visible in the renderer,
  not only in a panel.
- `README.md`, this file and `docs/roadmap.md` describe the state accurately — including what is unverified. Long
  experiment write-ups go to `docs/research/`, not into the README.

---

## 15. Known gaps (keep this list honest)

- **The headline score is not calibrated against real faces.** Since engine 0.7.0 a metric scores 100 only at the
  centre of its reference band (90 at the edges) instead of anywhere inside it, but the 0–100 aggregate still maps
  linearly onto the 1–10 scale, so scores sit high, and a PSL number does not yet mean a position in any population. Calibration is stage 1 of `docs/roadmap.md`.
- **`/api/ai/*` is protected by one shared password** (`FACELAB_API_PASSWORD`), not by accounts. Without a password
  the API only listens on loopback. Provider base URLs saved through the API must be on the host allowlist. Accounts
  come with stage 4 of the roadmap.
- Two files far exceed the ~300-line rule of §4: `apps/web/src/store/analysis.ts` (~1700 lines) and the editor page (~1360).
- The browser suite (`pnpm test:e2e`) is repeatable but not automatic: CI runs lint, format, typecheck, unit tests
  and the build, not the browser suite. It covers Chromium only, and visual QA is otherwise manual.
- Every browser test of MediaPipe detection uses renders of one 3D head scan. On real photographs its accuracy was
  measured once, on one studio dataset (MUCT, head turns up to about 21°; `docs/research/real-photo-evaluation.md`) whose
  terms for this project are unresolved — and on nothing else: no large turn, no real occlusion, no photograph from
  outside a studio. The manual path is first-class.
- **Detection is not trustworthy away from the frontal view.** The mesh carries no visibility information, so points
  hidden by the head's own rotation are emitted as `detected` with normal confidence; the yaw read from the
  transformation matrix under-reads (on the scan it is 0.83 of the turn up to 35° and 0.74 beyond 55° — a 40° turn
  reads about 32°; `docs/research/pose-calibration.md`); at about 60° of turn the face is lost (the edge is ragged and moves
  with the delegate), so a true profile is never detected and is placed by hand. Nothing in the code handles this
  yet — see `docs/archive/audit.md`, notes of 2026-11-11. Asking the detector's own mesh which points are hidden was
  measured on the scan and is not enough: it stops most hidden points and lets some through
  (`docs/research/mesh-visibility-experiment.md`). A corrected pose would not be enough either: a fitted correction holds for
  a pure turn and not once the head is also pitched or rolled, and where the head points does not say what the
  camera sees.
- **The head angles shown with a photograph are rough** (same document): the roll is the tilt of the line through
  the pupils, which on a turned head is not the head's roll; the yaw used for a landmark set without a stored pose
  (`yawFromLandmarks`) was off by a median of 12° to 17° on the scan; pitch has no reference to be checked against.
  The limits `composeQuality` applies to them (12° / 25°, 4° / 8°, 10°) have no recorded derivation, and the
  measurement did not change them.
- MediaPipe is pinned to 0.10.35 because the 1.x releases send usage metrics to Google (§8.2). The pin is the whole
  answer: an upgrade brings the question back.
- The role of an imported photograph (front / side / three-quarter) is not inferred from the picture; roles are
  handed out in selection order and confirmed by the user.
- PDF export is the browser print pipeline (print stylesheet), not a server-rendered PDF generator.
- Recommendations / "Your plan" and simulation previews from the reference product are not implemented; feature
  ratings and the report are the current equivalents.
- No absolute scale calibration yet: displayed distances are image pixels, and the UI says so. Proportions are the
  cross-photograph-comparable quantities.
- **A score from part of the model is labelled, not corrected.** Under `renormalize` an analysis with fewer inputs can
  score higher than the same face with more (9.35 from a front photograph, 8.07 with the profile added, on the unit
  fixtures). Engine 0.5.2 says "partial" and what is missing; it does not change the number. The threshold (0.8) is a
  round figure, not a measured one, and with the built-in profiles a score stays partial until most features are rated.
- **Scoring rules that are still open** (`docs/design/scoring-semantics.md`; the ones with variants and numbers
  ready are gathered in `docs/decisions-before-release.md`): whether `penalize` penalises a missing photograph (today
  a region does and a pillar does not), whether a corrected landmark counts as placed (D5), custom metrics in the
  score (D3-B), everything about estimated or out-of-range inputs (D4).
- **Coverage figures of snapshots made before engine 0.5.2 are counted differently.** They are marked "older count"
  and left out of the dashboard mean; nothing recomputes them.
- **The first automatic snapshot of a new analysis is empty.** The automatic snapshot is taken at the first save once
  a landmark set exists — which is before detection has delivered a point — so it records no score and 0 % coverage,
  and the next automatic one is ten minutes away. Found 2026-11-17; not changed (it decides what gets recorded).
- **Phones: laid out and operated in emulation only, upright only.** Every view fits and works by touch at 320 to
  430 px in Chromium with emulated touch (`apps/web/e2e/synthetic/responsive.e2e.ts`). No real device has been used — the
  checklist for one is `docs/phone-test-checklist.md` — and a phone lying on its side has never been tested: one
  emulated look found the width fitting and the photograph in the editor smaller than on the same phone upright.
- Guide layers are not persisted between editor visits (tool/layer preferences reset on navigation).
- Two tabs editing the same analysis are detected, not merged: the second save is refused and a person picks a
  version (or keeps both as two analyses). Limits: exercised in Chromium only; a browser without `BroadcastChannel`
  finds out at its next write or when the tab becomes visible again, not at once; a tab running a build from before
  2026-11-17 writes unconditionally and can still overwrite (a newer tab then notices and asks); following another
  tab's version clears the editor's undo steps. **This protection is for analyses only**: settings, scoring profiles
  and FaceGPT conversations are written as they come, and the tab that writes last wins.
- A page that dies without any event — a crashed or killed tab — loses nothing the next page start cannot restore:
  the change was copied to the journal when it was made. What can still be lost is a change made in the moment
  before the browser itself, or the machine, goes down; and with `localStorage` blocked or full there is no journal.
- **Every known limit of autosave, recovery and saving from several tabs is listed in `docs/saving-limits.md`.** That
  list is the complete one; the two entries above are its headlines.
- Mirror-pair editing is not implemented. Zoom is the wheel, the buttons, or two fingers on a touch screen (pointer
  drag pans, `F` centres the selection, Alt disables snapping; a finger never snaps).
- Persistence is single-owner: `ownerId`/`visibility` exist and are written, but nothing enforces access, there is no
  share file, no multi-workspace merge, and no image lifecycle abstraction beyond the local blob store.
- The in-app "Test pipeline" self-test runs the real detector on a generated image, so a real session can prove the
  pipeline in one click and copy a report.
- The MediaPipe model asset is not vendored; detection needs `public/models/face_landmarker.task` or CDN access.
  The in-app "Detector diagnostics" panel reports which assets and capabilities are available in a real session.
- No multi-user, sync or cloud storage: by design, local-first. What the browser stores can be evicted by the
  browser — the app does not ask for persistent storage — so the only copy outside it is an export a person makes.

## 16. Maintaining this document

Update the relevant section in the same commit as the change it describes. If a rule is deliberately broken, record
the exception and the reason here rather than leaving the code and the document in conflict.
