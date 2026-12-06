# Documentation map

Start with the [project README](../README.md), then the [roadmap](./roadmap.md). Everything else is reference.

| Document | What it is | Status |
| --- | --- | --- |
| [`architecture.md`](./architecture.md) | One-page tour: layers, data, where to change what (in Polish) | **Active** |
| [`deploy.md`](./deploy.md), [`cloud-setup.md`](./cloud-setup.md) | Hosting on Vercel; Supabase, Google sign-in, shared sets (in Polish) | **Active** |
| [`roadmap.md`](./roadmap.md) | Product vision, stages, next steps (in Polish — the owner's working document) | **Active** |
| [`../PROJECT_GUIDELINES.md`](../PROJECT_GUIDELINES.md) | Architecture rules, invariants, conventions, known gaps | **Active** |
| [`decisions-before-release.md`](./decisions-before-release.md) | Six scoring / data decisions with their consequences | Approved 2026-12-03, implemented in engine 0.6.0–0.7.0 |
| [`saving-limits.md`](./saving-limits.md) | What autosave, recovery and two tabs do and do not guarantee | Reference |
| [`phone-test-checklist.md`](./phone-test-checklist.md) | Checklist for a test on a real phone (not run yet) | Reference |
| [`../apps/web/e2e/README.md`](../apps/web/e2e/README.md) | How the browser harness works and how to run it | Reference |

## Design papers — `design/`

Proposals and analyses for parts of the engine. Each says what is built and what is only proposed.

| Document | Topic |
| --- | --- |
| [`design/scoring-semantics.md`](./design/scoring-semantics.md) | What a score means: input states, coverage, the "partial" label (engine 0.5.2 built the parts that move no score) |
| [`design/scoring-decisions.md`](./design/scoring-decisions.md) | D2, D5 and the 80 % label worked through with numbers |
| [`design/first-snapshot.md`](./design/first-snapshot.md) | The empty first automatic snapshot |
| [`design/landmark-visibility.md`](./design/landmark-visibility.md) | Hidden landmarks on turned heads — a design, not built |
| [`design/landmark-visibility-sources.md`](./design/landmark-visibility-sources.md) | Where visibility data could come from |

## Research — `research/`

Measurements made with the harness in `e2e/`. Their numbers are quoted by the README and the guidelines.

| Document | Question it answers |
| --- | --- |
| [`research/real-photo-evaluation.md`](./research/real-photo-evaluation.md) | How accurate is detection on real photographs (MUCT, 3755 images)? |
| [`research/calibration-london.md`](./research/calibration-london.md) | How well does the model estimate human ratings (London Set, cross-validated)? |
| [`research/stage1-report.md`](./research/stage1-report.md) | Stage 1 summary: what was calibrated, what is still open |
| [`research/mediapipe-benchmark.md`](./research/mediapipe-benchmark.md) | Why MediaPipe is pinned to 0.10.35 |
| [`research/mesh-visibility-experiment.md`](./research/mesh-visibility-experiment.md) | Can the face mesh tell which points are hidden? (Not reliably.) |
| [`research/pose-calibration.md`](./research/pose-calibration.md) | How far the head angles the app reads are from the true rotation |

## Archive — `archive/`

Kept for history, no longer maintained. Written during the first development passes (8–30 November 2026).

| Document | What it was |
| --- | --- |
| [`archive/PROJECT_STATE.md`](./archive/PROJECT_STATE.md) | Handover file between development passes |
| [`archive/development-log.md`](./archive/development-log.md) | What each pass built and verified |
| [`archive/audit.md`](./archive/audit.md) | Module-by-module audit of November 2026 |
| [`archive/roadmap-2026-11.md`](./archive/roadmap-2026-11.md) | The previous, engineering-focused roadmap |

## Keeping this tidy

- A new experiment write-up goes to `research/`, a proposal to `design/`. The README links to them; it does not
  repeat them.
- When a document stops being maintained, move it to `archive/` and add the one-line note at its top.
- The roadmap is updated when a stage starts or ends, not after every commit.
