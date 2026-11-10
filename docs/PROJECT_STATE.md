# FaceLab — project state

Handover document. A new session should be able to continue from this file plus the repository alone.
Last updated: 2026-11-08.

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
| Persistence | Solid (new) | schema v2 + migrations + ownership + portable v2, tested against a real v1 database |
| Geometry core | Solid | deterministic, pure, 91 metrics; pixel units only (no absolute calibration) |
| Landmark editor | Solid–Basic | guides, annotated measurements, metric focus, zoom/pan, annotation toggle; no loupe/snapping yet |
| Measurement tools | Solid | 8 kinds incl. ratio/parallel/perpendicular/symmetry; one chip per measurement |
| Detection (MediaPipe) | Hardened, unverified in sandbox | self-test + diagnostics exist precisely because inference cannot be observed here |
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

Verification performed: `tsc --noEmit` clean; **182 tests / 12 files** pass (incl. migration of a real v1 database,
portable round-trip, viewport invariants, clipboard failure modes); production build green; routes return 200.

## 7. Known limitations and open risks

- **No browser automation in this sandbox.** No visual, pointer, clipboard or inference verification. The detection
  self-test and diagnostics panel exist so a real session can produce that evidence; ask for the copied report.
- **Inference has never been observed here.** Model file `public/models/face_landmarker.task` is absent (404), so
  local detection needs the download or the CDN fallback.
- **Single-owner only.** `ownerId`/`visibility` are written but nothing enforces access; no share file, no merge,
  no conflict handling, no image namespace. Those are decisions still to be made with the product owner.
- Pixel units only; no absolute calibration; overlay density is not tuned for small faces.
- No loupe, snapping, mirror-pair editing, pinch zoom, or landmark search in the editor.
- Editor preferences (tool/layer/zoom) are not persisted between visits.
- AI calls are unverified (no keys in this environment); streaming and citations are missing.
- No retry/rollback UI for a partially failed import (the summary explains what was skipped).

## 8. Current priorities

Finish the core product properly, one module at a time; UX is part of each task, not a later phase.

1. **Landmark editor precision layer** — loupe, snapping, mirror pairs, landmark search, pinch zoom.
2. **Explain the geometry visually** — per-metric construction explanations and label de-collision.
3. **Detection confirmation in a real browser** — one self-test run plus a real photograph; then fix whatever the
   report shows.
4. **Only then** consider sharing/accounts boundaries (still not implementation without an explicit decision).

## 9. Exact next task

**Implement the editor precision layer (loupe + snapping + landmark jump), keeping the current interaction contract:**

1. Loupe: a magnified inset (≈4×) following the selected/dragged landmark, with crosshair and a 10-px grid.
2. Snapping with a visible indicator: to the symmetry axis, to a vertical/horizontal through a nearby landmark, and to
   the image centre line; a modifier key disables it. Snapping is a preview-only transform committed on drop.
3. Landmark search/jump in the Landmarks panel: filter the catalogue, select a point, centre the viewport on it
   (reuse `zoomViewportAt` so the maths stays in one place).
4. Tests: snapping geometry as pure functions; viewport centring.
5. Re-run `npm run typecheck`, `npm test`, `npm run build`; update this file, the roadmap and the log.

Do not start sharing/auth/cloud work. If a product decision is needed (e.g. "should a shared analysis keep the
original owner?"), ask first.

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
- Clipboard cannot be verified headlessly; the fallback dialog is the guarantee.
- Keep docs in sync: this file (state/next task), `docs/development-log.md` (what was verified vs not),
  `docs/roadmap.md` (status markers), `docs/audit.md` (status table + post-audit notes), `PROJECT_GUIDELINES.md` (rules).
- Commit on `arena/3fc77b43-psl-rating` with a message saying what changed **and what was verified**. Push to the same
  branch only.
