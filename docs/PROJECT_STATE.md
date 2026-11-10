# FaceLab — project state

Handover document. A new session should be able to continue from this file plus the repository alone.
Last updated: 2026-11-08 (iteration 3: editor precision + data integrity).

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
`runDetectionSelfTest()` that runs the real pipeline on a generated image.

## 3. Module status

| Module | Status | Notes |
|---|---|---|
| Persistence | Solid | schema v2, ownership, portable v2, explicit import-conflict policy, blob-ownership guard, tested against a real v1 database |
| Geometry core | Solid | deterministic, pure, 91 metrics; pixel units only (no absolute calibration) |
| Landmark editor | Solid | guides, annotated measurements, metric focus, bounded zoom/pan, 4× loupe, snapping with indicator, centre-on-point (`F`), touch-safe surface, annotation toggle |
| Measurement tools | Solid | 8 kinds incl. ratio/parallel/perpendicular/symmetry; one chip per measurement |
| Detection (MediaPipe) | Hardened, unverified in sandbox | mesh→landmark mapping extracted and unit-tested, typed failures, probes with HTTP status + content type, self-test; real inference still unobserved |
| Scoring / PSL | Solid | profiles, reliability, coverage, overrides, explanation trail, snapshots |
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
- Tooling: TypeScript pinned to 5.9 (Next 15 toolchain), `next.config.mjs`, Tailwind 3.

## 5. Branch and commits

Branch: `arena/3fc77b43-psl-rating` (the only branch this session pushes to).

```
b69f75f  feat(persistence): cloud-ready data boundary; harden detection; declutter editor
a277610  fix: clipboard fallback, hardened detection, geometry canvas UX
8c63453  feat(editor): metric focus — inspect any metric's construction over live landmarks
dfe50c3  feat(editor): geometry instrument layer — guides, annotated measurements, overlay renderer
47d5bd0  fix(settings): list real scoring profiles in the default-profile select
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

### Iteration 3 (this one)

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

## 7. Known limitations and open risks

- **No browser automation in this sandbox.** No visual, pointer, clipboard or inference verification. The detection
  self-test and diagnostics panel exist so a real session can produce that evidence; ask for the copied report.
- **Inference has never been observed here.** Model file `public/models/face_landmarker.task` is absent (404), so
  local detection needs the download or the CDN fallback.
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

1. **Confirm the editor and the detector in a real browser** (the author has to do this; the agent cannot). The
   checklist is in §10.
2. **Mirror-pair editing** — moving a landmark optionally moves its homologue about the estimated axis; pure maths,
   testable without a browser.
3. **Placement guidance** — the next missing landmark, its description and a sensible crop, so manual placement of 51
   points stops being a memory test.
4. **Explain the geometry visually** — per-metric construction explanations, label de-collision on small faces.
5. **Only then** consider sharing/accounts boundaries (still not implementation without an explicit decision).

## 9. Exact next task

**Mirror-pair editing, built on the snapping/viewport foundations:**

1. `domain/geometry/mirror.ts`: given the symmetry axis, a moved point and its homologue, return the mirrored position
   (`reflectPointAcrossAxis`), plus a pure test that reflection is involutive and preserves distance to the axis.
2. Editor: a `Mirror` toggle (default off) shown in the selected-landmark card, not the toolbar. When on and the point
   has a homologue from `HOMOLOGOUS_PAIRS`, dragging updates the homologue as a preview and commits both in one undo
   step (`edit()` once, never two pushes).
3. Show the paired landmark on the canvas (existing `highlightIds` already supports this) and a hint in the canvas HUD.
4. Tests: reflection maths, "one undo step", and that a missing homologue degrades to a normal drag.
5. Re-run `npm run typecheck`, `npm test`, `npm run build`; update this file, the roadmap, the log.

Do not start sharing/auth/cloud work. If a product decision is needed, ask first.

## 10. Running and verifying

```bash
npm install            # postinstall syncs MediaPipe WASM into public/mediapipe
npm run typecheck      # must be clean
npm test               # 182 tests / 12 files at the time of writing
npm run build          # stop `next dev` first — both use .next
npm run dev            # Next dev on 0.0.0.0:3000 (live preview)
```

- **Never run `next build` while `next dev` is running**: the build wipes `.next` and the dev server starts 500-ing.
- Detection needs a browser. To gather evidence: open an analysis → Quality tab → open *Detector diagnostics* →
  **Test pipeline**, then copy the report. It names the failing stage (WASM, model, inference) and the environment.

### Manual checklist (nothing here has been run by an agent)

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
- Commit on `arena/3fc77b43-psl-rating` with a message saying what changed **and what was verified**. Push to the same
  branch only.
