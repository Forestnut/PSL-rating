# FaceLab — project state

Continuity document for a new development session. Read this first, then the linked documents.
Last updated: 2026-11-08.

- Vision and long-term direction → this file (§1)
- Architecture rules that must survive any change → [`PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md)
- Module-by-module status and prioritised improvements → [`docs/audit.md`](./audit.md)
- Phased plan (functional / technical / visual) → [`docs/roadmap.md`](./roadmap.md)
- What was built and verified, per pass → [`docs/development-log.md`](./development-log.md)

---

## 1. Vision

FaceLab is a local-first facial anthropometry workbench: import photographs, place or detect landmarks,
measure geometry deterministically, score it against explicit, evidence-tagged reference models, and explain
every number. It starts as a personal tool and should stay **architecturally** ready for a professional,
possibly commercial product (accounts, sync, 3D scanning, client workflows) **without building those now**.

Long-term possibilities that guide architecture but are **not** current scope: 3D scanning/reconstruction,
3D morphology, AI reference models and simulations, stronger CV, professional reports, accounts and workspaces,
cloud sync, subscriptions, education, community, client workflows.

Rules that protect that future, in practice:

- Domain logic is pure and presentation-free (no React, no store, no DOM in `src/domain`).
- Storage is accessed only through `src/lib/db.ts` (IndexedDB today) — no direct `idb` calls in components.
- AI providers are interchangeable behind `src/server/*` + `src/ai/catalog.ts`; keys never reach the browser.
- Configuration (app defaults, providers) is separate from user data (analyses, images, snapshots).
- Every export path (JSON, CSV, Markdown) is versioned and portable — data must never be trapped.
- Do not add abstractions without a concrete need. Boundaries yes, speculative frameworks no.

## 2. Architecture overview

```
src/domain      pure: geometry, landmarks (+resolver), metrics (91), scoring, features, expression DSL,
                analysis compute/measurements/guides/quality, types
src/lib         IndexedDB (db), image pipeline, detection (MediaPipe), settings, export, clipboard, caches
src/store       zustand: ui (drawer/toasts), settings, analysis (single write path, hydrate/save/prune)
src/ai          provider catalogue + browser transport for /api/ai (no prompts, no secrets)
src/server      credential vault, provider transport, prompt templates, HTTP helpers (server-only)
src/hooks       useAnalysisData (memoised computation), useAI
src/components  ui primitives, layout shell, analysis panels, metric/editor/feature panels
src/app         App Router pages + /api/ai route handlers
tests           vitest: geometry, metrics, guides, measurements, expression, scoring, quality, AI, exports,
                SSR rendering. No browser automation available in this sandbox.
```

Dependency direction: `domain → lib → store → hooks → components → app`. No cycles.

## 3. Module status (short form; evidence in `docs/audit.md`)

| Module | Status | Note |
|---|---|---|
| Facial Analysis overview | Basic–Solid | complete pipeline, stat-heavy overview |
| Landmark editor | Basic → improving | guides, annotated measurements, metric focus, wheel zoom, drag-pan now in place; no loupe/snapping yet |
| Geometry & measurements | Solid core | deterministic, tested; px only (no absolute calibration) |
| Harmony | Basic | explorer is solid; no inline overlays |
| Angularity | Basic–Solid | curated focus metrics with construction preview |
| Dimorphism | Basic | reference-sex bands, no spatial view |
| Features | Partial | manual + AI ratings with provenance; no anchors/crops |
| PSL scoring | Solid | profiles, reliability, coverage, overrides, explanation trail |
| AI integration | Solid technically / unverified live | server-side keys, 6 providers, consent gate, strict JSON |
| FaceGPT | Basic–Solid | grounded context, no citations/streaming |
| Compare | Basic–Solid | deltas table, no swipe/overlay diff |
| History | Basic–Solid | snapshot timeline, pillar trend only |
| Profiles | Basic–Solid | deep editor, no live preview |
| Settings | Solid breadth | providers, detection, privacy, data round-trip |
| Detection (MediaPipe) | Hardened, still unverified in this sandbox | canvas input, serialised calls, GPU→CPU retry, diagnostics panel |

## 4. Decisions worth knowing

- **Measurement engine is pixel-space and scale-free by design**; absolute units need calibration (roadmap).
- **Front views use an estimated facial axis; profiles use the Frankfurt horizontal.** Metrics never mix frames.
- **Overlay primitives are the only drawing vocabulary.** `domain/metrics/overlay.ts` → `ImageWithOverlay`.
  Labels must render; pages must not hand-draw SVG geometry.
- **Guides are pure domain functions** (`domain/analysis/guides.ts`): thirds, fifths, symmetry axis, eye line,
  profile planes. They report missing landmarks instead of drawing partial constructions.
- **`measurementOverlay()` is the only measurement→geometry converter**; the editor and previews share it.
- **Editor uses a live preview resolver during drag**, so guides/values follow the drag without polluting undo.
- **Snapshots clone the scoring profile** so historical scores stay interpretable.
- **AI is optional and separated**: deterministic geometry first; explanations are additive and labelled.
- **Detection never pretends to work**: typed `DetectionError` (invalid-input/unsupported/wasm-load/model-load/
  inference/no-face), plus a copyable diagnostics report and a manual fallback.
- **Clipboard access may be denied** (permissions policy): `lib/clipboard.ts` always resolves, falls back to
  `execCommand`, then to a manual copy dialog. No unhandled rejections.
- Tooling constraints: TypeScript pinned 5.9 (TS 7 breaks Next 15); `next.config.mjs` (not `.ts`).

## 5. Branch and commits

Branch: `arena/3fc77b43-psl-rating` (push only to this branch).

Recent history (newest first):

```
45418aa  fix: clipboard fallback, hardened detection, geometry canvas UX
8c63453  feat(editor): metric focus — inspect any metric's construction over live landmarks
dfe50c3  feat(editor): geometry instrument layer — guides, annotated measurements, overlay renderer
47d5bd0  fix(settings): list real scoring profiles in the default-profile select
94e8372  feat(metrics): extend harmony, profile and regional symmetry to 91 definitions
```

Run `git log --oneline -5` for the authoritative list.

## 6. Completed work (summary)

- Full app: import/quality, detection + manual editor, analysis sections, scoring with profiles and overrides,
  features, FaceGPT, compare, history, library, profiles, settings, report export/print.
- Geometry instrument: labelled/annotated overlays, arrowheads, arcs, structural guides with live updates,
  metric focus, measurement isolation/visibility, wheel zoom, drag-pan, guide annotation toggle.
- Reliability: hardened detection pipeline with diagnostics; clipboard fallback; typed error surfaces.
- 156 unit/SSR tests, clean typecheck, production build green.

## 7. Outstanding issues / known limitations

- **No browser automation in this sandbox** — no visual or pointer-interaction verification. This is the
  single biggest risk for editor work; treat any "looks fine" claim as unverified.
- **MediaPipe detection cannot be reproduced here** (no model asset, no browser). The pipeline is hardened and
  instrumented, but the user's specific failure needs their diagnostics report to confirm the cause.
- Local model file is absent (`public/models/face_landmarker.task` 404 → CDN fallback). README documents the
  download; the diagnostics panel shows which assets are reachable.
- Pixel units only; no absolute calibration. Guide/overlay clutter on small faces is not tuned.
- No IndexedDB migration runner yet; no interactions tests; no pinch zoom; loupe/snapping/mirror editing not done.
- AI hosted calls unverified (no keys here); streaming not implemented.
- Editor preferences (tool, layers, zoom) do not persist between visits.

## 8. Current priorities

Follow the "finish things properly" rule: one module → understand → improve thoroughly → test → refine UX →
document → only then move on. **Do not start new modules to add surface area.**

1. Stabilise the geometry/editor module (this iteration's goal): verify, fix, refine — not expand.
2. Then Phase 2 precision tools (loupe, snapping, mirror editing, landmark search, wheel/pinch zoom).
3. Then metric-focus depth and per-metric explanations (Phase 3).
4. UX is part of each task, not a later phase: hierarchy, contextual controls, progressive disclosure.

## 9. Exact next recommended task

**Finish the geometry module's precision layer.** Concretely:

1. Add a **loupe**: a magnified inset that follows the dragged/most recently selected landmark (canvas region
   around the point, 4× scale, crosshair, pixel grid every 10 px).
2. Add **snapping** with a visible indicator: to the symmetry axis, to the vertical through a nearby landmark,
   and to horizontal alignment with a neighbour; modifier key disables it. Snapping must be a preview-only
   transform committed on drop (same pattern as the drag preview).
3. Add **landmark search/jump** in the editor side panel: filter the catalogue, select a point, centre the
   canvas on it (pan + zoom), so a 51-point catalogue stops being a scrolling list.
4. Add **interaction tests** if a browser becomes available (Playwright): drag → commit → undo → redo,
   measurement creation, guide toggles, isolation.
5. Re-run `npm run typecheck`, `npm test`, `npm run build`; update this file, the roadmap marks and the log.

Before adding anything else, ask: does the geometry module now feel complete and reliable? If not, keep
iterating on it.

## 10. How to continue in a new session

1. `git status` and `git log --oneline -5`; work only on `arena/3fc77b43-psl-rating`.
2. Read this file, then `PROJECT_GUIDELINES.md` (§5 overlay/guide contract, §11 testing).
3. Install and verify:
   ```
   npm install
   npm run typecheck
   npm test          # 156 tests at time of writing
   npm run build     # stop any running `next dev` first: both use .next
   npm run dev       # Next dev on 0.0.0.0:3000 for a live preview
   ```
4. **Do not run `next build` while `next dev` is running** — the build wipes `.next` and the dev server starts
   returning 500s until restarted.
5. Detection: the app needs `public/models/face_landmarker.task` (README) or CDN access. Without a browser you
   cannot verify detection; use the in-app "Detector diagnostics" to collect facts from a real session.
6. Keep docs synced: `docs/PROJECT_STATE.md` (this file), `docs/development-log.md` (what was verified / not),
   `docs/roadmap.md` (status markers), `docs/audit.md` (status table + post-audit notes).
7. Commit on the branch with a message that says what changed and what was verified. Push to the same branch only.
