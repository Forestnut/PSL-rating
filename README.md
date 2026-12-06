# FaceLab

Facial analysis in the browser: import a photograph, detect or place landmarks, measure proportions, symmetry and
angularity deterministically, and score them against an editable assessment model (PSL by default). Optionally, a
language model explains the numbers — it never produces them.

> FaceLab is the working name; the repository is `PSL-rating`, and PSL is the name of the score's scale.
>
> Scores are experimental aesthetic assessments, not a medical or psychological judgement. **The headline score is
> not yet calibrated against real faces** (see *Status*).

**Stage:** private tool for the author and a few friends, live at <https://facelab-alpha.vercel.app>. Analyses are stored
in the browser; an account (optional, Supabase) is needed only to rate faces with friends. The long-term goal is a
commercial product; the plan is in [`docs/roadmap.md`](./docs/roadmap.md).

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
| Rating | An estimate of how people would rate the face (1–7, with a range and a percentile), calibrated on a public dataset |
| Rate faces | Optional account: add photographs with consent, vote in pairs, rank with Bradley–Terry; private or in shared sets with friends |
| Data | IndexedDB in the browser, autosave with crash recovery, JSON backup / restore, CSV / Markdown / print-to-PDF export |

## Quick start

```bash
corepack enable       # once: provides the pnpm version pinned in package.json
pnpm install          # also copies the MediaPipe WASM files into apps/web/public/mediapipe/wasm
pnpm dev              # http://localhost:3000
```

Landmark detection loads its model from `/models/face_landmarker.task` and, if that is missing, from Google's public
model storage. To work offline, put the file there (otherwise place landmarks by hand):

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
Tailwind CSS 3, zustand, zod, idb, Supabase (accounts, optional), MediaPipe Tasks Vision 0.10.35 (pinned exactly: 1.x sends usage metrics to Google —
[`docs/research/mediapipe-benchmark.md`](./docs/research/mediapipe-benchmark.md)). `apps/api`: NestJS. Tests: Vitest,
Puppeteer. Later `services/ml` (Python). Every feature keeps working without AI; language and vision models stay
optional.

## Status (2026-12-06)

- Lint, format check, type check and **over 1,100 unit tests** pass in CI on every pull request; the production build
  succeeds. Browser tests (`pnpm test:e2e`) are run by hand — see [`apps/web/e2e/README.md`](./apps/web/e2e/README.md).
- **Score calibration:** the geometric index (a metric inside its band scores 100, a smooth curve around the optimum)
  is not a PSL position. Next to it the app shows an *estimated rating by people* (1–7, range, percentile), fitted on
  the London Set (102 faces; cross-validated r ≈ 0.53, of which sex alone explains about 0.42). That is a first,
  honest step, not a finished calibration: [`docs/research/calibration-london.md`](./docs/research/calibration-london.md).
  A separate PSL number waits for more data (own pair comparisons from friends).
- **Detection accuracy** was measured once, on 3755 studio photographs (MUCT): frontal median error 3.6 % of the
  interpupillary distance. Turned heads, real occlusion and phone photographs are not measured; hidden points of a
  turned head are reported as detected. Details: [`docs/research/real-photo-evaluation.md`](./docs/research/real-photo-evaluation.md).
- **Interface:** light, Apple-like, with glass surfaces; works at 320–430 px in emulation and is checked by a browser
  test for labels, headings and focus. No real phone has been tested ([`docs/phone-test-checklist.md`](./docs/phone-test-checklist.md)).
- **Hosting and cloud:** the web app is a static site on Vercel; accounts, photographs and votes live in Supabase with
  row level security ([`docs/deploy.md`](./docs/deploy.md), [`docs/cloud-setup.md`](./docs/cloud-setup.md)). The AI API is
  not deployed online.

## Documentation

[`docs/architecture.md`](./docs/architecture.md) is the one-page tour (in Polish) of how the pieces fit.
[`docs/README.md`](./docs/README.md) is the map: roadmap, design papers, research write-ups, engineering limits and
the archived log of the first development passes.
