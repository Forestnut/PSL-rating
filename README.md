# FaceLab

A local-first facial anthropometry workbench. Import photographs, place landmarks (or detect them in the browser),
measure facial geometry deterministically, score against editable assessment profiles, compare snapshots over time
and — optionally — ask a language model to explain the numbers.

> **FaceLab reports experimental aesthetic assessments.** It is not a medical device, not a diagnosis, not a health
> assessment and says nothing about a person's worth. Reference ranges are population summaries with wide variation,
> and every one of them is tagged with how well-supported it is.

---

## What it does

**Measurement**
- In-browser landmark detection (MediaPipe Face Landmarker, WASM) with graceful fallback to manual placement.
- A real landmark editor: drag, add/delete custom points, group visibility, arrow-key nudge, zoom/pan, display
  rotation, undo/redo, confidence colouring, dependency highlighting ("used by 6 metrics") and guided placement of
  missing core landmarks.
- Geometry instrument layer: toggleable facial thirds, fifths, symmetry axis (with per-pair asymmetry connectors),
  interpupillary line and — on profile — Frankfurt horizontal, facial plane and mandibular plane. Constructions
  update live while a landmark is dragged, report the landmarks they are waiting for, and are built from the same
  resolver the metrics use.
- Annotated geometry: measurement values, angle arcs, arrowheads and reference-line labels are drawn on the
  photograph (not only in the side panel), with marker and text sizes that stay constant on screen at any resolution.
- Metric focus in the editor: select any of the 91 metrics and its own construction is drawn live while you drag
  landmarks, with the current value, score, reliability and formula shown alongside. Measurements can be isolated
  or hidden per row without deleting them.
- Instrument-grade canvas interaction: cursor-anchored wheel zoom, bounded drag-to-pan from empty space (a click still
  means "deselect"), double-click reset, a 4× loupe over the active point, snapping to the symmetry axis or a
  neighbour's alignment (Alt disables it), `F` to centre the selection, touch-safe dragging, and an annotation toggle
  for crowded photographs.
- Resilient browser integration: clipboard writes fall back to a manual copy dialog when a permissions policy
  blocks them; landmark detection normalises the image, serialises calls and reports a copyable diagnostics snapshot
  when it cannot run.
- Repeatable detection: the CPU delegate is the default, because it computes the same landmarks on every device. The
  GPU can be chosen in Settings → Detection: its results differ from the CPU's by a few pixels and between devices,
  and it falls back to the CPU when it fails. Whether it is faster depends on the hardware (it was not under the
  software rendering of the test machine; `docs/mediapipe-benchmark.md`). Every landmark set records the delegate that
  produced it.
- *Detect* never overwrites your work: run again on a view that already has landmarks, it replaces only the
  detector's own points. Landmarks you corrected, placed by hand or defined yourself keep their position and their
  provenance; one undo step restores the previous set.
- A landmark you removed stays removed: *Detect* leaves it out, through reloads, undo / redo and a backup, until you
  place it by hand, put it back as it was, or allow detection for it again. The landmark list shows it as *removed*,
  not as one nobody placed.
- Manual geometry tools: distance, angle, ratio, reference line, parallel, perpendicular, midpoint, symmetry offset,
  plus one-click presets (facial midline, interpupillary line, E-line, S-line, jawlines, mandibular plane).
- 91 declared metrics (43 front harmony, 19 side harmony, 6 symmetry, 13 angularity, 10 dimorphism) across five
  categories. Each one carries a
  formula, source landmarks, reference band, evidence tag, reliability and a visual overlay.

**Interpretation**
- Provenance is first-class: measured (cyan), manual (violet), AI (amber), derived scores. Overrides are labelled
  where the number is shown.
- Configurable scoring profiles: scale (0–10, 1–10, custom), curve kind and steepness, aggregation method, category
  and per-metric weights, trust weights per provenance, missing-data policy, region layer, pillar/region overrides.
- A score says what it rests on. Every input a profile asks for is listed with its state — measured, rated, needs a
  photograph, needs a landmark, not rated — and one sentence saying what to do. Two coverage figures: how much of the
  scoring model was evaluated, and how much of what the supplied photographs allow. A score from less than 80 % of the
  model is labelled *partial*; it is not altered and not withheld.
- Snapshots freeze values, scores, feature ratings and the profile together — history, compare and progress charts
  operate on immutable states.
- Feature analysis for what geometry cannot see (skin, under-eye area, eyes, brows, lips, teeth, hair) with explicit
  rating anchors, manual or vision-model ratings, notes and attribution.
- Reusable metric detail panel: value, range, score, formula, overlay construction, source-landmark confidences,
  history, interpretation and stored AI explanation.

**Assistant**
- Provider-independent AI: Ollama (local), OpenAI, Anthropic, Mistral, any OpenAI-compatible endpoint, plus a clearly
  labelled offline demo. Per-task model routing, server-side keys, consent-gated remote vision.
- FaceGPT: grounded chat over one analysis, saved conversations, model switching, and a "show what the model sees"
  view of the exact grounding payload.

**Data**
- Everything lives in IndexedDB in your browser. Images are local blobs behind object URLs.
- Changes are saved by themselves, and every change is also copied to a small recovery journal the moment you make
  it. If the tab crashes, is killed or is discarded before the save went through, the next start restores the change
  and says so. What this cannot cover: a browser or a machine that goes down in the instant before the browser has
  written the copy to disk.
- Export everything as one JSON file (including images and settings), import a backup, export metrics as CSV, report as
  Markdown, or print to PDF. Imports never merge blindly: you choose *keep mine* (default), *replace*, or *keep both*.
  Full local deletion with a confirmation step.

---

## Screens

| | |
| --- | --- |
| Dashboard | library overview, score trend, next steps |
| New analysis | drag-and-drop intake, role assignment, quality report, profile setup |
| Editor | landmarks, measurements, quality, detection |
| Harmony / Angularity / Dimorphism | metric explorers, overlays, trait positions |
| Features | rated features with anchors and provenance |
| Scoring | explanation trail, coverage and missing inputs, overrides, snapshots |
| AI analysis | explanations, routing, storage |
| Report | print-ready document + exports |
| History / Compare / FaceGPT / Library / Profiles / Settings | progress, diffs, chat, custom metrics, models, configuration |

---

## Quick start

```bash
npm install          # also copies MediaPipe WASM into public/mediapipe/wasm
npm run dev          # http://localhost:3000
```

Optional landmark model (otherwise place landmarks manually, or set a URL in Settings → Detection). Without it
detection is skipped and the app says so — use Settings → Detection or the editor's Quality tab to see exactly
which assets and browser capabilities are available:

```bash
mkdir -p public/models
curl -L -o public/models/face_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
```

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server on `0.0.0.0:3000` |
| `npm run build` / `npm start` | Production build and server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit suite (no browser needed); `npm run test:watch` keeps it running and repeats it on every change |
| `npm run test:e2e` | Builds the app and drives it in Chrome on synthetic images — see `e2e/README.md` |
| `npm run test:photos` | Detection against hand-placed reference landmarks on your own photographs (never committed) |
| `npm run eval:muct` | Detection against the 3755 hand-annotated photographs of the MUCT database, which you download yourself — result in `docs/real-photo-evaluation.md`. **Not to be run until the dataset's terms for this project are settled** (same document, §1) |
| `npm run bench:mediapipe` | Compares builds of `@mediapipe/tasks-vision`: timings, memory, output, network |
| `npm run exp:visibility` | Two experiments on renders of one head scan. Can the detector's mesh tell which points the camera sees? — `docs/mesh-visibility-experiment.md`. How far are the head angles the app reads from the rotation that was applied? — `docs/pose-calibration.md`. One alone: append `-- e2e/visibility/<name>.exp.ts` |
| `npm run lint` | **Does not run.** The script is `next lint`, and the repository has neither an ESLint configuration nor ESLint among its dependencies: the command stops and asks how to set one up. The build skips linting too (`next.config.mjs`). The static check that exists is `npm run typecheck` |

---

## AI configuration (optional)

Keys are **never** stored in the browser. Provide them to the server through environment variables or the settings
screen, which writes `.facelab/keys.json` (mode 0600, git-ignored).

```bash
# .env.local or the process environment
FACELAB_OPENAI_KEY=...
FACELAB_ANTHROPIC_KEY=...
FACELAB_MISTRAL_KEY=...
FACELAB_OLLAMA_URL=http://127.0.0.1:11434        # local server
FACELAB_COMPATIBLE_URL=http://127.0.0.1:8080/v1  # LM Studio, vLLM, llama.cpp…
```

Local providers (Ollama, local OpenAI-compatible servers) never send data off the machine and are exempt from the
remote-image consent gate. Remote vision requires an explicit toggle in **Settings → AI**.

Without any provider, the app is fully functional: measurements, scoring, features (manual), compare, history,
reports and exports all work. AI actions explain what is missing instead of pretending.

---

## Architecture at a glance

```
src/domain      pure geometry, landmarks, metrics, scoring, expression DSL, analysis model, geometry guides
src/lib         persistence (contracts + IndexedDB adapter + migrations), image pipeline, detection, settings, export
src/store       zustand: ui, settings, analysis (single write path)
src/ai          provider catalogue + browser transport for /api/ai
src/hooks       useAnalysisData, useAI
src/components  ui primitives, layout shell, analysis/metric/editor/feature panels
src/app         App Router pages + /api/ai route handlers
src/server      credential vault, provider transport, prompt templates
tests           vitest: geometry, metrics, expression, scoring, quality, AI parsing, persistence, detection, editor maths
```

**Local-first, cloud-ready.** Analyses, images, chats and settings live in this browser. Everything the app needs
from storage is behind `src/lib/persistence` (repository contracts, a single IndexedDB adapter, versioned record
migrations), records carry their own `ownerId`/`visibility`/`schemaVersion`, and backups are self-describing files that
can be re-imported years later. Adding accounts or cloud storage later means a new adapter and an auth gate — not a
rewrite of the analysis engine. No analysis, image or setting is uploaded today.

Read `PROJECT_GUIDELINES.md` before changing the domain, scoring or AI layers — it states the invariants
(deterministic geometry, provenance separation, evidence tags, no arbitrary code execution, privacy). The development
history and honest verification status live in `docs/development-log.md`.

---

## Status

- Typecheck clean, 891 unit tests passing (including migration of a real v1 database, a portable round-trip, import
  conflict policies with rollback, mesh→landmark mapping, snapping, viewport centring, the missing-input list, the
  detection runtime's log routing, the merge rule of *Detect*, removed landmarks, the save queue, the unsaved-change
  journal, two tabs on one analysis, a page that dies without warning, 216 scoring scenarios compared with a
  record of the previous engine, and the pose calibration's published figures recomputed from its record),
  production build succeeds.
- A browser suite (`npm run test:e2e`, 202 tests) drives the production build in Chrome with the real MediaPipe model:
  import, detection, editing on the photograph with undo / redo, *Detect* over hand-placed and over removed points,
  autosave across reload / navigation / tab close / a crashed renderer / a store that rejects writes, two tabs on one
  analysis, what the Scoring page says about a score, every page
  route, the missing-model path and the hosts the app contacts — and every view at five phone widths (320 to 430 px),
  operated by emulated touch. Its input is a set of **renders of one 3D head scan**:
  a pass shows that the pipeline runs, not that landmarks are accurate on photographs. Phones are emulated in
  Chromium, upright; no real device has been used. A checklist for one is in `docs/phone-test-checklist.md` — it has
  not been run.
- **Accuracy on real photographs has been measured on one dataset** (MUCT: 3755 studio photographs of 276 people,
  landmarks placed by hand; `docs/real-photo-evaluation.md`). Frontal, the detected landmarks are 3.6 % of the
  interpupillary distance from the hand-placed ones in the median and 9.6 % at the 90th percentile; eyes and mouth
  are the best (2–3 %), inner eyebrow ends, the alar base and the chin the worst (5–10 %). Every point the annotators
  marked as hidden by the nose or the side of the face (1420, at head turns of only about 10° and 20°) was returned
  by the detector as an ordinary landmark. **Not measured:** head turns beyond about 20° and profiles, real occlusion,
  outdoor or phone photographs, differences by age or skin tone, and 11 of the 45 detectable landmarks. The document
  names the datasets that would cover these and what their licences allow. These figures describe one studio dataset;
  they are not "the accuracy of FaceLab". **MUCT's terms are "freely available for academic use"; whether this
  project's use is covered is unresolved, and the dataset is not used further until it is** — the next evaluation
  is planned on COFW (CC-BY 4.0), which has real occlusion.
- Scoring engine 0.5.2 changed what a score *says*, not what it *is*: no score moved against the previous engine in
  216 scenarios. What did change is the coverage figure — it now counts every input a profile asks for, so it reads
  lower than before (55 % instead of 61 % for a front-only analysis in the test fixtures) and cannot be compared with
  a figure in a snapshot made earlier; those are marked "older count". A high score can still come from a small part
  of the model: read the *partial* label. Which rules should change the number itself is undecided
  (`docs/design/scoring-semantics.md`).
- The last edit survives an immediate reload, navigation or closed tab (it used to be lost every time), and a page
  that dies without warning: the change is copied aside when it is made and put back at the next start.
- The same analysis open in two tabs no longer loses work: a save that would overwrite a version its tab has not seen
  is refused, both versions are kept, and the tab asks which to keep — both, the other one, or this one. A tab with
  nothing unsaved simply follows the other. Nothing is merged field by field. This protects analyses; settings,
  scoring profiles and FaceGPT conversations are written as they come. Everything saving does *not* promise is listed
  in `docs/saving-limits.md`.
- *Detect* keeps points a person placed or corrected; it replaces only the detector's own. Detection runs on the CPU
  unless the GPU is chosen in Settings → Detection, and each run records which delegate produced it.
- On the frontal render, detection placed every core landmark. Away from the frontal view it is **not reliable yet**: points hidden by
  the head's rotation are still reported as detected, and a true profile is not detected at all — place profile
  landmarks manually. Details in `docs/audit.md` (notes of 2026-11-11). A way to recognise hidden points from the
  detector's own mesh was measured on the rendered scan and falls short of what its design asks for: it would stop
  most of them and still let some through (`docs/mesh-visibility-experiment.md`). Nothing of it is in the app.
- The head angles the app reads from a photograph were measured against known rotations of the same rendered scan
  (`docs/pose-calibration.md`): the stored yaw is about 0.83 of the true turn up to 35° and 0.74 beyond 55°, the
  stored roll is right on a head that is not turned and follows the tilt of the eye line on one that is, and the
  face is lost at about 60° of turn. One scan, no photograph; nothing in the app was changed because of it, and a
  good pose reading would not show which landmarks the camera sees.
- **What waits for a decision before any more is built** — two scoring rules, what the headline says about a partial
  score, the first automatic snapshot, how hidden landmarks are to be handled, and the terms of two datasets — is on
  one page: `docs/decisions-before-release.md`.
- The MediaPipe runtime is pinned to `@mediapipe/tasks-vision` **0.10.35** — exactly, no version range. The 1.x
  releases report usage metrics to Google while a detector is loaded; 0.10.35 is the last one that does not, and it
  returned identical landmarks in the comparison (`docs/mediapipe-benchmark.md`, which also says how to repeat the
  comparison before ever changing the version). The browser suite fails if the app contacts any foreign host.
- If detection misbehaves, open an analysis → Quality → *Detector diagnostics* → **Test pipeline**: it runs the real
  detector on a generated image and names the failing stage (WASM, model download, inference) in a copyable report.
- Backups exported by the previous build (format v1) still import; the import summary reports anything it had to skip.
- The editor's precision aids (loupe, snap indicator, `F` centring, touch dragging) are unit-tested as maths but have
  not been exercised by a human in a browser yet; `docs/PROJECT_STATE.md` §10 has the checklist.
