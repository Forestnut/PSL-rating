# FaceLab

Facial analysis in the browser: import a photograph, detect or place landmarks, measure proportions, symmetry and
angularity deterministically, and score them against an editable assessment model (PSL by default). Optionally, a
language model explains the numbers — it never produces them.

> FaceLab is the working name; the repository is `PSL-rating`, and PSL is the name of the score's scale.
>
> Scores are experimental aesthetic assessments, not a medical or psychological judgement. **The headline score is
> not yet calibrated against real faces** (see *Status*).

**Stage:** private tool for the author and a few friends. Single user, no accounts, everything stored in the browser.
The long-term goal is a commercial product; the plan is in [`docs/roadmap.md`](./docs/roadmap.md).

---

## What works today

| Area | What it does |
| --- | --- |
| Import | Drag-and-drop front / side / three-quarter photographs, image quality report, roles confirmed by the user |
| Detection | MediaPipe Face Landmarker (WASM, in the browser) places 45 of 51 landmarks on a frontal photograph. **Side profiles are not detected** — those points are placed by hand |
| Editor | Drag, add and remove landmarks; loupe, snapping, zoom / pan, undo / redo; guides (thirds, fifths, midline, Frankfurt plane); any metric's construction drawn live |
| Metrics | 91 metrics (front harmony, side harmony, symmetry, angularity, dimorphism), each with formula, reference band and an evidence tag (`established` / `contested` / `heuristic`) |
| Scoring | Configurable profiles: scale, curve, weights, regions, missing-data policy. Every input is listed with its state; coverage is shown next to the score |
| Features | 32 observable features (skin, hair, eyes, brows, lips…) rated by hand or by a vision model |
| History | Immutable snapshots, compare two states, progress charts |
| AI (optional) | Ollama, OpenAI, Anthropic, Mistral or any OpenAI-compatible server; keys stay on the server; images go to a remote model only after explicit consent |
| Data | IndexedDB in the browser, autosave with crash recovery, JSON backup / restore, CSV / Markdown / print-to-PDF export |

## Quick start

```bash
corepack enable       # once: provides the pnpm version pinned in package.json
pnpm install          # also copies the MediaPipe WASM files into apps/web/public/mediapipe/wasm
pnpm dev              # http://localhost:3000
```

Landmark detection needs the model file (otherwise place landmarks by hand):

```bash
mkdir -p apps/web/public/models
curl -L -o apps/web/public/models/face_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
```

AI is optional. Provide keys through the environment (`FACELAB_OPENAI_KEY`, `FACELAB_ANTHROPIC_KEY`,
`FACELAB_MISTRAL_KEY`, `FACELAB_OLLAMA_URL`, `FACELAB_COMPATIBLE_URL`; see `apps/api/.env.example`) or through Settings → AI,
which writes `apps/api/.facelab/keys.json` (git-ignored). The AI routes are served by `apps/api` (NestJS); the web app
forwards `/api/*` to it (`FACELAB_API_URL`, default `http://127.0.0.1:3001`). Before the API is reachable by anyone
else, set `FACELAB_API_PASSWORD` (it refuses to listen beyond loopback without one) and enter the same password in
Settings → AI.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Web (`127.0.0.1:3000`, or `FACELAB_WEB_HOST`) and API (`127.0.0.1:3001`) together; `dev:web` / `dev:api` for one |
| `pnpm build` / `pnpm start` | Production build; `start` runs the web server and the API together (`start:web` for the web alone) |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm test` | Unit tests (Vitest, no browser) |
| `pnpm test:e2e` | Builds the app and drives it in Chrome on renders of a 3D head scan — [`apps/web/e2e/README.md`](./apps/web/e2e/README.md) |
| `pnpm test:photos` | Detection accuracy against your own hand-annotated photographs (never committed) |
| `pnpm eval:muct` / `bench:mediapipe` / `exp:visibility` | Research harnesses — see [`docs/research/`](./docs/research/) |
| `pnpm lint` | ESLint (`eslint.config.mjs`) |
| `pnpm format` / `format:check` | Prettier: rewrite / only check |

## Architecture

```
packages/domain          @facelab/domain — pure TypeScript: geometry, landmarks, 91 metrics, scoring engine and
                         profiles, expression language. Tests in packages/domain/tests.
apps/web/src/lib         browser infrastructure: persistence (IndexedDB adapter + migrations), detection, images, export
apps/web/src/store       zustand stores; one write path for analyses
apps/web/src/hooks       React reads over stores and domain
apps/web/src/components  UI primitives, layout, editor, metric and analysis panels
apps/web/src/pages       one file per screen; routes in apps/web/src/router.tsx
apps/api                 NestJS API: /api/ai/* behind a password — credential vault, provider transport, prompts
packages/ai              provider catalogue and request contracts shared by web and api
apps/web/tests, e2e      unit tests; browser harness and research experiments
```

Dependencies point one way: `domain → lib → store → hooks → components → app`. `@facelab/domain` imports nothing from
React or the browser, so the server can compute the same scores. The rules every change must respect
(deterministic geometry, visible provenance, no invented data, no `eval`) are in
[`PROJECT_GUIDELINES.md`](./PROJECT_GUIDELINES.md).

**Stack:** a pnpm monorepo. `apps/web`: React 19 + Vite + React Router (a client-side SPA), TypeScript 5.9,
Tailwind CSS 3, zustand, zod, idb, MediaPipe Tasks Vision 0.10.35 (pinned exactly: 1.x sends usage metrics to Google —
[`docs/research/mediapipe-benchmark.md`](./docs/research/mediapipe-benchmark.md)). `apps/api`: NestJS. Tests: Vitest,
Puppeteer. Later `services/ml` (Python). Every feature keeps working without AI; language and vision models stay
optional.

## Status (2026-12-02)

- Type check clean, **978 unit tests in 44 files pass**, production build succeeds. About 200 browser tests exist
  (`pnpm test:e2e`). CI (GitHub Actions, `.github/workflows/ci.yml`) runs lint, format check, typecheck, unit
  tests and the build on every pull request and on `main`.
- **Score calibration:** a metric inside its reference band scores 100, and the 0–100 aggregate maps linearly onto the
  1–10 scale. A rendered head scan with 55 % of the model evaluated reads 7.38 "High". Until the score is calibrated
  against rated faces, treat the headline number as a relative indicator, not a PSL position.
- **Detection accuracy** was measured once, on 3755 studio photographs (MUCT) — a historical measurement, not
  repeated and not used further unless the dataset's authors permit it: frontal median error 3.6 % of the
  interpupillary distance. Turned heads, real occlusion and phone photographs are not measured; hidden points of a
  turned head are reported as detected. Details: [`docs/research/real-photo-evaluation.md`](./docs/research/real-photo-evaluation.md).
- Phones: every view works at 320–430 px in emulation; no real device has been tested
  ([`docs/phone-test-checklist.md`](./docs/phone-test-checklist.md)).
- Scoring and data decisions approved on 2026-12-03, not yet implemented: [`docs/decisions-before-release.md`](./docs/decisions-before-release.md).

## Documentation

[`docs/README.md`](./docs/README.md) is the map: roadmap, design papers, research write-ups, engineering limits and
the archived log of the first development passes.
