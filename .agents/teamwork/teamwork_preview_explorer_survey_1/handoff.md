# Survey Handoff Report — FaceLab Codebase, UI/UX, Competitor & Feasibility Audit

> **Core Findings (Executive Summary):** FaceLab already has a rock-solid local deterministic anthropometry engine (`@facelab/domain`: 51+ landmarks, 91+ metrics, MediaPipe 0.10.35 WASM, 468-pt mesh triangulation, Supabase RLS friend groups), but its product shell is structured as an unauthenticated 27-route developer workbench with `/` bypassing the landing page, **17+ core pages unlocalized**, a stubbed static "Community" page, non-link group invite codes, broken production AI (no deployed `apps/api`), a **critical `vercel.json` `Permissions-Policy: camera=()` bug blocking live camera scanning in production**, and a **clipped `Dashboard.tsx` trend chart (`yMax={10}` on 0–100 data)**. Transforming FaceLab into a commercial FaceIQ Labs competitor is highly feasible by introducing a public `/` showcase + auth-gated sleek app shell, fixing production camera/AI blockers, consolidating 27 fragmented routes into a clean product IA, and upgrading 3D + video scanning with lazy-loaded WebGL (`three`) and MediaPipe `VIDEO` mode while honoring strict static test invariants (`contrast.test.ts`, `controls.test.tsx`, `dependency-pin.test.ts`, `plain-language.test.tsx`).

---

## 1. Observation

All observations below were directly verified via `view_file`, `list_dir`, `find_by_name`, `run_command` (`find`, `grep`, `git log`), and `google_search`.

### 1.1 Monorepo Structure, Stack & Build/Deploy Pipeline

- **Workspace layout** (`pnpm-workspace.yaml`, `package.json`, `apps/`, `packages/`, `services/`, `supabase/`):
  - `apps/web` (`@facelab/web`): Vite 8.0.11 (Rolldown bundler) + React 19.2.5 + React Router 7.14.1 (`createBrowserRouter`) + Tailwind CSS 3.4.19 + `motion` 12.39.0 + `lucide-react` 1.16.0 + `zustand` 5.0.12 + `immer` 11.1.4 + `@supabase/supabase-js` 2.103.3 + `@mediapipe/tasks-vision` **`0.10.35` (exact pin)** + `@fontsource-variable/inter` + `@fontsource/jetbrains-mono`.
  - `apps/api` (`@facelab/api`): NestJS 12.6.3 optional AI proxy (`/api/ai/*`), password-protected (`FACELAB_API_PASSWORD`), stores keys in `.facelab/keys.json` or env vars.
  - `packages/domain` (`@facelab/domain`): Pure TypeScript anthropometry engine (landmarks, 91+ metrics, calibration models, Bradley–Terry ranking, planning/simulation, photo consistency, 3D mesh projection & Bowyer–Watson Delaunay triangulation). Zero DOM/I/O dependencies.
  - `packages/ai` (`@facelab/ai`): Shared AI provider catalog (`ollama`, `openai`, `anthropic`, `mistral`, `openai-compatible`, `demo`) and prompt contracts.
  - `services/ml`: Python calibration fitting script (`fit_calibration.py`).
  - `supabase/`: Postgres migrations and RLS test suite (`supabase/tests/run.sh`).
- **CI Pipeline** (`.github/workflows/ci.yml:15-48`):
  1. `pnpm install --frozen-lockfile` (Node 22; runs `apps/web` `postinstall` -> `scripts/sync-mediapipe.mjs` copying WASM binaries to `apps/web/public/mediapipe/wasm`).
  2. `pnpm lint` (ESLint 9 flat config `eslint.config.mjs` — `tseslint.recommended`, `react-hooks`, `react-refresh`).
  3. `pnpm format:check` (Prettier 3.8.2; ignores `*.md` via `.prettierignore`).
  4. `pnpm typecheck` (`tsc --noEmit` across all workspaces).
  5. `pnpm test` (`vitest run` across `packages/domain`, `packages/ai`, `apps/api`, `apps/web`).
  6. `pnpm build` (builds `web` and `api`).
  7. `database` job: installs Postgres and runs `supabase/tests/run.sh`.
- **Production Deployment (`vercel.json:1-64`)**:
  - Builds ONLY `@facelab/web` (`outputDirectory: "apps/web/dist"`). No `apps/api` or serverless `/api` functions are configured or deployed.
  - SPA fallback rewrite (`vercel.json:5`): `"/((?!api/).*)" -> "/index.html"`.
  - **CRITICAL BUG (`vercel.json:55-58`)**: Response header sets `"Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()"`, explicitly denying camera access (`getUserMedia`) on the production Vercel origin even for same-origin pages!
  - **SEO blocker (`apps/web/index.html:7`)**: `<meta name="robots" content="noindex, nofollow" />`.
- **Build-time Env Injection (`apps/web/vite.config.ts:16-38`, `apps/web/src/lib/cloud.ts:25-31`)**:
  - Only 3 env vars reach the browser bundle via `__FACELAB_CLOUD__`: `FACELAB_SUPABASE_URL`, `FACELAB_SUPABASE_ANON_KEY`, `FACELAB_AUTH_GOOGLE`.
  - Rolldown code-splitting groups (`vite.config.ts:51-64`): `vendor-react`, `vendor-motion`.
- **Git / Environment Hygiene**:
  - `.gitignore:1-13` does NOT ignore `.agents/`; `git status --short` shows `?? .agents/`.
  - `node_modules` is not pre-installed in this fresh checkout (verified via `pnpm --filter @facelab/web test` returning `vitest: not found`).
- **Styling & Theme System (`apps/web/src/styles/globals.css`, `glass.css`, `tailwind.config.ts`, `lib/theme.ts`)**:
  - 3 themes via `data-theme` on `<html>`: `light` (default, `#f5f5f7`), `dark` (`#090a0c`), `warm` (`#f6f1e9`). Bootstrapped inline in `index.html:12-24` to prevent FOUC.
  - Semantic RGB-triplet tokens: `canvas`, `panel`, `raised`, `ink`, `muted`, `faint`, `line`, `accent`, `measured`, `manual`, `ai`, `good`, `warn`, `bad`.
  - 4-layer liquid glass system (`.lg`, `.lg-pill`, `.lg-refract` using SVG `#lg-refraction` on Chromium, `.ambient` 3 animated radial blobs) + WCAG touch-target sizing under `@media (pointer: coarse)` (`globals.css:339-392`).
  - `tailwind.config.ts:39-53` defines a compact custom font scale (`3xs: 9px` up to `4xl: 34px`).

---

### 1.2 Complete Route, Navigation, Component & i18n Inventory

- **Router (`apps/web/src/router.tsx:33-86`) — 27 total route entries**:
  - *Standalone (outside `AppShell`)*: `/welcome` (`Welcome`), `/share` (`PublicShare`).
  - *Workspace (inside `AppShell` — 16 top-level routes)*: `/` (`Dashboard`), `/new` (`NewAnalysis`), `/library` (`Library`), `/history` (`History`), `/compare` (`Compare`), `/profiles` (`Profiles`), `/facegpt` (`FaceGPT`), `/guides` (`Guides`), `/progress` (`Progress`), `/community` (`Community`), `/groups` (`Groups`), `/rate` (`Rate`), `/account` (`Account`), `/settings` (`Settings`), `/privacy` (`Privacy`), `/terms` (`Terms`).
  - *Per-analysis (`/analysis/:id/*` — 10 active pages + 3 redirects)*: index (`Results`), `summary` (`Overview`), `editor` (`Editor`), `features` (`Features`), `plan` (`Plan`), `simulate` (`Simulate`), `scoring` (`Scoring`), `ai` (`AI`), `card` (`ShareCard`), `report` (`Report`), plus redirects `harmony`/`angularity`/`dimorphism` -> `?tab=...`.
- **Navigation Architecture (`apps/web/src/components/layout/navigation.ts`, `TopNav.tsx`, `BottomNav.tsx`, `MoreMenu.tsx`)**:
  - `WORKSPACE_NAV` (4 items): `Dashboard`, `History`, `Compare`, `FaceGPT`.
  - `CONFIG_NAV` (9 items lumped under "Configure"): `Guides`, `Progress`, `Community`, `Friend groups`, `Scoring Profiles`, `Metric Library`, `Rate faces`, `Account`, `Settings`.
  - `analysisNav` (5 tabs): `Results`, `Landmarks`, `Features`, `Plan`, `Report`.
  - `analysisSecondaryNav` (4 dropdown items under "Tools"): `Summary`, `Scoring`, `Simulate`, `AI assistant`.
  - `MoreMenu.tsx:51-119`: On mobile (`variant="sheet"`), renders up to **25 navigation items** across 4 sections (`This analysis`, `Tools`, `Places`, `Configure`) + 3 legal links (`Landing`, `Privacy`, `Terms`).
  - `TopNav.tsx:297-382`: Floating pill bar (`max-w-[1240px]`), includes brand, tabs (switches context between workspace vs analysis), `SaveStatus` ("Saved locally" dot), `EN/PL` locale toggle, `Search (⌘K)` button, `+ New analysis`, and desktop `More` popover. On mobile (`< lg`), `AnalysisSwitcher` disappears and only a static truncated analysis name is shown (`TopNav.tsx:326-332`).
- **i18n Coverage Audit** (`grep -rn 'useLocale\|pickLocale'` across `apps/web/src/pages/` and `components/layout/`):
  - **Localized (12 files)**: `Welcome.tsx`, `Guides.tsx`, `Progress.tsx`, `Community.tsx`, `Groups.tsx`, `Privacy.tsx`, `Terms.tsx`, `settings/AppearanceSettings.tsx`, `TopNav.tsx`, `MoreMenu.tsx`, `navigation.ts`, and *partially* `Compare.tsx` (header/consistency localized; `SidePicker`, `profileMismatch`, diff table, empty state hardcoded English).
  - **100% Unlocalized / Hardcoded English (17+ pages + core shell components)**: `Dashboard.tsx`, `NewAnalysis.tsx`, `History.tsx`, `FaceGPT.tsx`, `Account.tsx`, `Rate.tsx`, `Profiles.tsx`, `Library.tsx`, `Settings.tsx` (tabs + 4 of 5 sub-tabs), `PublicShare.tsx`, ALL 10 `/analysis/:id/*` pages (`Results`, `Overview`, `Editor`, `Features`, `Plan`, `Simulate`, `Scoring`, `AI`, `ShareCard`, `Report`), plus `BottomNav.tsx:52,75`, `CommandPalette.tsx`, `AnalysisSwitcher.tsx`, `Onboarding.tsx`, `GuidedCamera.tsx`, `FaceStage.tsx`, `FaceMesh3D.tsx`, `ParameterList.tsx`, `InteractiveResultCard.tsx`.

---

### 1.3 Verified Bugs, Product Gaps & UI/UX Friction Points

| # | Severity | Location | Exact Verified Observation |
|---|---|---|---|
| 1 | **Critical** | `vercel.json:57` | `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()` blocks `getUserMedia` in production on Vercel — breaking `GuidedCamera.tsx` and preventing live video scanning. |
| 2 | **High** | `Dashboard.tsx:150,238`, `compute.ts:232`, `DataViz.tsx:529` | `Dashboard` plots `s.summary.overall` (`scores.raw`, 0–100 scale) on `<TrendChart yMin={0} yMax={10} />`. For score `72`, `yFor(72) = -707.2px`, clipping the entire chart off the top of the SVG once a user has ≥3 snapshots. |
| 3 | **High** | `vercel.json`, `ai/client.ts:55,111`, `FaceGPT.tsx:738-779`, `analysis/AI.tsx:488` | Production Vercel has no `/api/ai/*` server (`apps/api` is unhosted). Both `/facegpt` and `/analysis/:id/ai` always fall back to `aiOff` ("AI is off" + manual prompt copy-paste). Having two separate AI pages also required `<ModeClarifier>` callouts on both screens. |
| 4 | **High** | `router.tsx:37,45`, `Welcome.tsx:100-154,548-580`, `Dashboard.tsx:212` | `/` renders local `Dashboard` (or `<Onboarding>` if `!onboardingDismissed` — even when analyses exist!), hiding the marketing page at `/welcome`. `Welcome.tsx` uses a flat cartoon SVG (`IllustratedFace`), shows an unfinished `"Cloud Pro (Planned) / No checkout yet / Roadmap"` pricing table, and has no auth-gated entry flow. |
| 5 | **High** | `Community.tsx:1-1325` | 1,325 lines of hardcoded static guide articles + 4 static "Creator protocols" + a `"Coming in Stage 5+"` roadmap tab. Zero real DB-backed posts, comments, likes, short-form videos/reels, user profiles, or product recommendations. |
| 6 | **High** | `Groups.tsx:346-358,535-592,660-687`, `Rate.tsx:29-435` | Friend Groups only copy raw 8-character codes (`A7K9M2P4`), no shareable invite links (`/groups?join=...` or `/join/:code`). Exposes raw developer SQL instructions (`supabase/migrations/20261206000000_shared_sets.sql`, `SQL Editor → Run`) in UI (`Groups.tsx:535-592`). Users must upload photos separately on `/rate` before sharing them to a group. |
| 7 | **High** | `Account.tsx:288-516` | No user profiles, avatars, handles, bios, roles (`admin`/`moderator`/`user`), or admin panel. Subtitle literally says *"Needed only for the cloud features. The app works without it."* |
| 8 | **Medium** | `Settings.tsx:49`, `Library.tsx:40`, `tailwind.config.ts:14-29` | Uses non-existent Tailwind utility `bg-surface/50` (`surface` is not a token in `tailwind.config.ts`), leaving accordion containers transparent. |
| 9 | **Medium** | `TopNav.tsx:27,30`, `BottomNav.tsx:47`, `Results.tsx:66`, `ParameterList.tsx:181` | Hardcoded light-mode white inset shadows (`inset_0_1px_0_rgba(255,255,255,0.95)`) look overly bright/harsh in dark theme (`data-theme="dark"`). |
| 10 | **Medium** | `BottomNav.tsx:52,75`, `CommandPalette.tsx`, `AnalysisSwitcher.tsx`, 17+ pages | Language switcher (`EN/PL`) leaves mobile bottom nav, command palette, and all core analysis/dashboard/new/history/account/settings flows in English. |
| 11 | **Medium** | `NewAnalysis.tsx:546-767`, `GuidedCamera.tsx:260-327` | Still-photo capture only (`accept="image/*"` + single-frame capture polling `IMAGE`-mode MediaPipe every `650ms`). Exposes technical fields (`Scoring profile`, `Three-quarter`, `snapshotted`) on first scan. |
| 12 | **Medium** | `Results.tsx:300`, `FaceStage.tsx:243`, `Compare.tsx:590,599,662` | On mobile (`< lg`), `FaceStage` is `sticky top-[5.5rem] z-20` at `36svh` height + caption, covering nearly half the viewport while scrolling `ParameterList`. `Compare.tsx` omits `<Page>` wrapper. |
| 13 | **Low** | `index.html:7`, `.gitignore:1-13` | `noindex, nofollow` prevents search indexing for public launch; `.agents/` missing from `.gitignore`. |

---

### 1.4 Existing Test Invariants & CI Constraints

#### A. Strict Static / Architectural Invariants (MUST NOT BREAK)
1. **`apps/web/tests/controls.test.tsx:16-21`**: No raw `<select` or `type="file"` in any `.tsx` file under `apps/web/src/` outside `components/ui/Controls.tsx`. `Select` must retain native `<select>`, `<svg>` chevron (no `▼`), and `pointer:coarse)]:h-11`. `FileInput` must retain `class="hidden"` on default variant and `role="alert"` on error.
2. **`apps/web/tests/contrast.test.ts:13-144`**:
   - Reads `:root`, `:root[data-theme="light"]`, `:root[data-theme="warm"]` RGB triplets directly from `apps/web/src/styles/globals.css`.
   - Every token in `ink, muted, faint, accent, measured, manual, ai, good, warn, bad` MUST meet **WCAG AA ≥ 4.5:1** against `canvas`, `panel`, `raised` AND against translucent `.panel` blended over `wash-1`, `wash-2`, `wash-3` at `--glass-alpha`.
   - In `:root` (dark), `luminance(ink) > luminance(muted) > luminance(faint)` and `contrast(accent, canvas) >= 3`.
   - **No `text-faint/<opacity>` or `text-muted/<opacity>`** anywhere in `apps/web/src/**/*.{ts,tsx}` (`contrast.test.ts:74`).
   - **No `opacity: 0.x` anywhere in `globals.css`** (`contrast.test.ts:85`: `expect(css).not.toMatch(/opacity:\s*0?\.\d/)` — put translucent opacity rules in `glass.css` or Tailwind classes instead!).
   - **No `disabled:opacity` in `Button.tsx`** (`contrast.test.ts:87`).
3. **`apps/web/tests/plain-language.test.tsx:9-31` & `ux-polish.test.tsx:82`**: Default SSR output of `SettingsPage`, `LibraryPage`, `AppearanceSettings`, and analysis pages must NOT contain developer jargon (`/\benv\b/i`, `/FACELAB_/`, `/base url/i`, `/\btoken/i`, `/landmark id/i`, `/expression (language|syntax)/i`, `/formula/i`, `/\bbearer\b/i`).
4. **`apps/web/tests/dependency-pin.test.ts:18-78`**: `@mediapipe/tasks-vision` MUST stay pinned to exact `"0.10.35"` (no `^`/`~`) in `apps/web/package.json`, `pnpm-lock.yaml`, `node_modules`, and `public/mediapipe/wasm`, with zero references to `odml.pa.googleapis.com`. **Note:** This does NOT forbid adding other dependencies (e.g., `three`).
5. **`apps/web/tests/share-card.test.ts:20-39` & `compare-consistency.test.tsx:233`**: Exported SVG share cards and Before/After cards MUST NEVER contain `<image`, `href=`, or `data:image` (strict zero-photo invariant).
6. **`apps/web/tests/shortcuts.test.tsx:16-56`**: Bidirectional parity between `TOOLS` hotkeys and `editorToolShortcuts(TOOLS)`, and between `GLOBAL_SHORTCUTS` (`G` + key) and `GO_TO_ROUTES`.
7. **`apps/web/tests/groups.test.tsx:215-278`**: Group photos MUST be fetched via RLS-checked `storage.download()` (NEVER `createSignedUrls` / `createSignedUrl`), with `URL.revokeObjectURL` cleanup.
8. **`apps/web/tests/index-html.test.ts:7-36`**: Viewport must allow pinch-zoom (no `maximum-scale` / `user-scalable=no`); favicon, apple-touch-icon, manifest, OG & Twitter meta tags and corresponding `public/*` assets must exist. (`noindex, nofollow` is NOT tested and can safely be removed.)
9. **`apps/web/e2e/synthetic/third-party.e2e.ts:51-70`**: Core local import + landmark detection flow MUST make zero third-party network requests (any new assets/fonts/3D helpers must be bundled locally, not loaded from CDNs).
10. **SSR-safety across Vitest (`apps/web/vite.config.ts:69`)**: Vitest runs in `environment: "node"` using `renderToString` / `renderToStaticMarkup` for component/page tests. Any new WebGL, camera, `window`, `document`, or `localStorage` code MUST guard against `typeof window === "undefined"` so SSR tests never crash.

#### B. Coupled UI/Route Tests Requiring Lockstep Updates During Redesign
If routes, navigation arrays, landing page copy, or Community/Groups/AI layouts change, these exact test files contain hardcoded assertions and MUST be updated cleanly alongside the redesign:
- `apps/web/tests/landing-legal.test.tsx` (asserts `WORKSPACE_NAV` length 4 & labels, `CONFIG_NAV` `/guides` & `/groups`, `WelcomePage` exact strings including `"Cloud Pro (Planned)"` & `"No checkout yet"`, `MoreMenu` legal links).
- `apps/web/tests/community-hub.test.tsx` (asserts `WORKSPACE_NAV` length 4, exact `CONFIG_NAV` entries for `/progress` & `/community`, and static `CommunityPage` `"Forum & Reels Roadmap"` / `"Coming in Stage 5+"` strings).
- `apps/web/tests/ux-polish.test.tsx` (asserts `analysisNav` length 5 & `analysisSecondaryNav` length 4, `FaceGPT`/`AI` `ai-off-card` & offline prompt helper strings).
- `apps/web/tests/public-share.test.tsx` (asserts `routes[0].children` contains `"welcome"` and `"share"`, plus `PublicSharePage` link `href="/welcome"`).
- `apps/web/tests/groups.test.tsx` (asserts `groups-schema-missing` SQL migration strings, `Create 7-day invite code`, `Share photo to group`).
- `apps/web/tests/ai-off.test.tsx`, `face-mesh-3d.test.tsx`, `guided-camera.test.tsx`, `scan-flow.test.tsx`, `compare-consistency.test.tsx`, `guides.test.tsx`, `progress-tracker.test.tsx`, `theme.test.ts`, `i18n.test.ts`.
- `apps/web/e2e/synthetic/routes.e2e.ts` (iterates `WORKSPACE_ROUTES` and `ANALYSIS_SECTIONS`).

---

### 1.5 Competitor Benchmark — `faceiqlabs.com`

Verified via Google search across `faceiqlabs.com` (`/`, `/llms.txt`, `/support/getting-started`, `/support/facial-analysis`, `/support/scores`, `/support/facegpt`, `/support/faq`) and independent reviews (`thefaceanalysis.com`, `thefacereport.com`, `glowupface.com`, Trustpilot):

- **Positioning & Brand Promise**: *"FaceIQ Labs — The Self-Improvement System for Your Appearance."* High-contrast, polished dark-luxury aesthetic, clear value proposition above the fold: *"Analyze your face across 100+ metrics, get a personalized improvement plan, and track your progress over time."*
- **Core Product Architecture (6 Focused Pillars)**:
  1. **Analyze** (Front + Side photo -> 70–100+ metrics organized into **4 clear pillars**: *Harmony*, *Angularity*, *Dimorphism*, *Features* + 0–10 score).
  2. **Improve / Plan** (Separates structural *Harmony/Dimorphism* from changeable *Angularity/Features* into actionable levers).
  3. **Simulate v1.0** (Interactive before/after visual & score preview).
  4. **FaceGPT 1.5** (Built-in conversational AI advisor grounded in your own ratios, e.g., *"Why is my side Harmony score different from my front score?"*).
  5. **Celebs / Reference Comparisons** (Browse scored reference profiles and compare ratios).
  6. **Track** (Progress check-ins over time).
- **Onboarding & Conversion Flow**: Public landing page at `/` with 3-step visual flow (`1. Upload front & side` -> `2. Analyze 4 pillars` -> `3. Improve & Track`) -> free teaser (side profile free) -> account/checkout gate (`$24.99–$49.99/mo` or `~$120/yr` upfront) -> focused dark-mode web app workspace.
- **FaceIQ Labs Weaknesses FaceLab Can Exploit to Win**:
  1. *Hidden pricing & subscription backlash* (reviewers cite surprise annual billing and refund friction) -> FaceLab offers transparent free core + honest optional tiers.
  2. *Perceived score inflation* (Trustpilot users complain it inflates almost everyone to 6–7) -> FaceLab uses transparent, deterministic geometry + calibrated statistical models + visible confidence intervals.
  3. *Opaque black-box metrics without inspectable landmarks* -> FaceLab shows real interactive 51+ landmarks, loupe editing, and a rotatable 3D face mesh.
  4. *Mandatory cloud upload* -> FaceLab runs detection locally in WASM with explicit privacy consent for cloud features.
  5. *No integrated social/community/product hub* -> FaceLab can unify Friend Groups (shareable links), Community Forum + Reels/Videos, Product Recommendations, and built-in FaceGPT inside one cohesive platform.

---

### 1.6 Visual, 3D, Animation & Video-Scan Feasibility

- **Motion & Glass (`motion` 12.39.0 + `glass.css`)**: Already installed, code-split (`vendor-motion`), and respecting `useReducedMotion()`. Ready for high-impact hero choreography, scroll-linked reveals (`useScroll`/`useTransform`), shared-layout tab springs, and smooth page transitions.
- **3D Rendering Upgrade (`FaceMesh3D.tsx` + Landing Hero 3D)**:
  - *Current implementation* (`FaceMesh3D.tsx:228-285`): CPU Canvas2D painter's algorithm clipping ~850 Delaunay triangles per frame (`ctx.clip()` + `ctx.transform()` + `ctx.drawImage()`). Works without WebGL, but CPU-heavy on mobile, lacks GPU lighting/specular/Fresnel shaders, and cannot power a silky 60fps interactive 3D hero head.
  - *Recommended path*: Add `three` (+ `@types/three` devDep) loaded **strictly via `React.lazy()`** into its own `vendor-three` Rolldown chunk (`vite.config.ts`). Avoid `@react-three/fiber` v8 (React 19 peer dependency friction); a lightweight vanilla Three.js wrapper in a React component is ~130KB gzipped, SSR-safe (`typeof window === "undefined"` guard), zero React-version risk, and directly reuses `@facelab/domain/geometry/mesh3d.ts` (`normalizeMesh3d`, `MESH_CONTOURS`, `PROPORTION_LINKS`) and `mesh3dTriangles.ts` (`triangulateMesh2d`).
  - *Dual payoff*: (1) Upgrades `FaceMesh3D` to smooth 60fps WebGL textured mesh with studio lighting, Fresnel rim highlight, animated laser scan plane, and automatic Canvas2D fallback when WebGL2 is absent; (2) Powers an interactive, pointer-reactive 3D biometric wireframe/glass head on the `/` landing hero!
- **Camera Video Scanning Feasibility**:
  - `@mediapipe/tasks-vision@0.10.35` natively includes `FaceLandmarker` `runningMode: "VIDEO"` (`detectForVideo(video, timestampMs)`), which tracks inter-frame landmarks + `facialTransformationMatrixes` (head yaw/pitch/roll) far faster than `IMAGE` mode's full re-detection (`lib/detection.ts` currently only opens `IMAGE` mode and `GuidedCamera.tsx:316` polls every `650ms`).
  - With `vercel.json:57` fixed to `Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=()`, we can build a **Guided Video Scan** workflow: live camera preview with real-time 3D pose ring -> user slowly looks straight -> turns 45° -> turns 90° profile -> MediaPipe `VIDEO` mode tracks `pose.yaw`/`pitch`/`roll` + sharpness (`pixelStats`) and automatically captures the sharpest canonical keyframes for Front, 3/4, and Side views in ~5 seconds, falling back cleanly to still upload / phone camera `<FileInput capture>` on unsupported devices.

---

## 2. Logic Chain

1. **Why the current site feels like a developer tool instead of a sleek consumer product** (Obs §1.2, §1.3 #4, #5, #6, #7):
   - Visiting `/` dumps first-time users directly into an unauthenticated local `Dashboard`/`Onboarding` instead of a commercial landing experience (`router.tsx:45`), while `/welcome` is hidden in a footer link and advertises unfinished `"Cloud Pro (Planned)"` cards (`Welcome.tsx:548-580`).
   - Navigation spreads 27 routes across 4 separate menus (`WORKSPACE_NAV`, `CONFIG_NAV` with 9 mismatched items, `analysisNav`, `analysisSecondaryNav`) — mixing power-user authoring tools (`Scoring Profiles`, `Metric Library`) with consumer destinations (`Guides`, `Progress`, `Community`, `Friend groups`).
   - Only 9/26 pages are localized (`grep` Obs §1.2), so Polish users immediately hit walls of English on every core flow.
2. **Why core product capabilities appear broken or incomplete on production** (Obs §1.1, §1.3 #1, #2, #3, #5, #6):
   - `vercel.json:57` (`camera=()`) actively blocks the browser camera API on Vercel, breaking `GuidedCamera` in production.
   - `vercel.json` deploys static files only without `/api/ai/*`, forcing `FaceGPT` and `AI Insights` permanently into `AIOffCard` offline copy-paste mode on the live URL.
   - `Dashboard.tsx:238` uses `yMax={10}` on 0–100 `summary.overall` values (`compute.ts:232`), breaking the home trend chart.
   - `Community.tsx` is a static article list + roadmap stub, `Groups.tsx` lacks clickable invite URLs and shows raw SQL migration instructions, and `Account.tsx` has no profile/role/admin model.
3. **Why a cohesive redesign can beat `faceiqlabs.com` without sacrificing FaceLab's technical moat** (Obs §1.4, §1.5, §1.6):
   - FaceLab already owns the hardest parts (`@facelab/domain` deterministic math, 51+ editable landmarks, 468-pt mesh geometry, Supabase RLS foundation, zero-photo share cards, motion/glass primitives).
   - Combining a dark-luxury-capable public landing page at `/` (with interactive WebGL 3D face scan visual) + auth-gated app workspace (`/app/*` or authenticated shell with optional local guest mode if desired) + consolidated ~6-destination IA + live video sweep capture + real DB-backed Community/Reels/Shop/Admin + working serverless AI (`/api` Vercel Functions or Supabase Edge Functions) directly closes every gap against FaceIQ Labs while keeping FaceLab's transparency & privacy advantages intact.
   - Because all static test invariants (§1.4A) are now cataloged down to exact regexes (`opacity: 0.x` in `globals.css`, `text-faint/\d+`, no raw `<select>`/`type="file"`, MediaPipe `0.10.35` pin, WCAG AA ≥ 4.5:1 across 3 themes, SSR-safe Node rendering), downstream architects and implementers can redesign boldly without hitting surprise CI regressions.

---

## 3. Caveats

1. **Live runtime & test execution not performed**: `node_modules` is not installed in this fresh checkout (`vitest: not found`), so baseline `pnpm test`/`pnpm build` pass status was inferred from the repo's recent merged PRs (`git log`) and static code inspection rather than executed live. Implementers must run `pnpm install` first.
2. **`faceiqlabs.com` direct HTML/CSS fetch unavailable**: Direct HTTP fetch via `read_url_content` returned a DNS error (`www.faceiqlabs.com` unreachable from sandbox network), so competitor findings rely on Google Search index snippets of `faceiqlabs.com` (official landing page, `/llms.txt`, `/support/*` docs) plus 2026 third-party reviews. Visual/CSS specifics of FaceIQ Labs were not directly inspected via browser rendering.
3. **Backend/Supabase schema & `apps/api` internals out of scope**: Per dispatch boundaries, `supabase/migrations/*`, `apps/api/src/*`, and `packages/domain/src/scoring/*` internals were intentionally left to the Backend/Domain explorer(s). Only their frontend contracts (`ai/client.ts`, `lib/cloud.ts`, `lib/sharedSets.ts`, `compute.ts:createSnapshot`, `geometry/mesh3d*.ts`) were inspected here.
4. **Live Vercel deployment env vars not inspected**: Whether `FACELAB_SUPABASE_URL` / `FACELAB_SUPABASE_ANON_KEY` or any AI provider keys are currently set in Vercel project settings cannot be observed from the local repo alone.

---

## 4. Conclusion

FaceLab is ready for a **major product & visual transformation** — its domain math is mature, while its frontend shell, information architecture, visual polish, and production wiring are holding it back. Key actionable priorities for the Design & Architecture phase:

1. **Immediate Production Bug Fixes**:
   - Change `vercel.json:57` `Permissions-Policy` from `camera=()` to `camera=(self)` (unblocks guided camera & video scanning on Vercel).
   - Fix `Dashboard.tsx:238` `<TrendChart>` Y-axis domain (remove hardcoded `yMax={10}` or pass `scores.display` matching scale).
   - Replace undefined `bg-surface/50` in `Settings.tsx:49` and `Library.tsx:40` with `bg-panel/60`; replace hardcoded light-mode white inset shadows (`rgba(255,255,255,0.95)`) with CSS theme variables so dark theme looks ultra-sleek.
   - Remove `<meta name="robots" content="noindex, nofollow" />` in `index.html:7` when launching publicly; add `.agents/` to `.gitignore`.
2. **Public Landing Page at `/` + Auth-Gated Product Architecture**:
   - Promote a redesigned, dramatic public Landing Page to `/` (keeping `/welcome` as redirect/alias for backwards compatibility): showcase interactive 3D WebGL biometric head + live ratio probes, clear 4-pillar breakdown (Harmony, Angularity, Dimorphism, Features), before/after & video-scan preview, FaceGPT + Community preview, transparent free/pro tiers (no `"No checkout yet / Roadmap"` banners), and clear `Sign In` / `Get Started` CTAs.
   - Gate the full app workspace behind authentication (e.g., `/login` / `/signup` + `/app` or auth-aware `/` -> Dashboard for signed-in users, Landing for signed-out visitors) with real user profiles (username, avatar, bio, role) and a dedicated role-gated Admin Panel (`/admin`).
3. **Radical IA & Navigation Simplification**:
   - Consolidate 27 scattered routes into **5–6 crisp primary destinations** (e.g., `Home/Scan`, `Analyses` [combining History + Compare + Results], `FaceGPT`, `Community` [Forum + Reels + Friend Groups with shareable `/join/:code` links + Curated Products/Shop], `Progress` [Habits + Score Trends], and `Profile/Settings` [hiding power-user `Scoring Profiles`, `Metric Library`, `Detection/AI` under an Advanced/Lab section]).
   - Merge `/facegpt` and `/analysis/:id/ai` into one unified, actually-working production FaceGPT experience (backed by Vercel Serverless Functions or Supabase Edge Functions).
   - Consolidate the 10 `/analysis/:id/*` subpages into a focused 4-tab Studio (`Overview & Results`, `Landmarks & 3D`, `Plan & Simulate`, `Share & Report`), and make `FaceStage` non-sticky or compact-collapsible on mobile (`< lg`).
4. **High-Impact Interactive & Visual Upgrades**:
   - **3D WebGL (`three`, lazy-loaded)** for both the `/` landing hero biometric head and upgraded 60fps `FaceMesh3D` (with Canvas2D fallback & SSR guard).
   - **Guided Video Face Scanner** in `NewAnalysis` / `GuidedCamera` using MediaPipe `VIDEO` mode (`detectForVideo`) to capture Front + 3/4 + Side frames in one guided head turn.
   - **Full EN/PL i18n** across 100% of pages and shell components (`BottomNav`, `CommandPalette`, `Dashboard`, `NewAnalysis`, `Account`, all analysis tabs, Community, Admin).
5. **Preserve Non-Negotiable Test Invariants** while updating coupled UI tests (`landing-legal.test.tsx`, `community-hub.test.tsx`, `ux-polish.test.tsx`, `groups.test.tsx`, `public-share.test.tsx`, `routes.e2e.ts`) in lockstep with the new IA.

---

## 5. Verification Method

Any reviewer or implementer can independently verify every observation and test invariant with:

1. **Verify critical production bugs directly in files**:
   - Camera block: `grep -n 'Permissions-Policy' vercel.json` -> line 57 (`camera=()`).
   - Dashboard chart clip: inspect `apps/web/src/pages/Dashboard.tsx:150,238`, `packages/domain/src/analysis/compute.ts:232`, `apps/web/src/components/ui/DataViz.tsx:523-529`.
   - Undefined Tailwind class: `grep -rn 'bg-surface' apps/web/src/` -> `Settings.tsx:49`, `Library.tsx:40` vs `apps/web/tailwind.config.ts:14-29`.
   - i18n gaps: `grep -rn 'useLocale\|pickLocale' apps/web/src/pages/ apps/web/src/components/layout/ | cut -d: -f1 | sort | uniq -c`.
   - SEO & git hygiene: `grep -n 'noindex' apps/web/index.html` (line 7) and `cat .gitignore`.
2. **Run full CI verification suite (after `pnpm install`)**:
   ```bash
   pnpm install
   pnpm lint
   pnpm format:check
   pnpm typecheck
   pnpm test
   pnpm build
   ```
3. **Targeted invariant checks** (run fast during frontend iteration):
   ```bash
   pnpm --filter @facelab/web exec vitest run \
     tests/contrast.test.ts \
     tests/controls.test.tsx \
     tests/plain-language.test.tsx \
     tests/dependency-pin.test.ts \
     tests/share-card.test.ts \
     tests/shortcuts.test.tsx \
     tests/index-html.test.ts \
     tests/i18n.test.ts
   ```
4. **Invalidation conditions**:
   - If `apps/api` is deployed separately and proxied via Vercel rewrites/env vars, finding #3 (production AI off) would change.
   - If `vercel.json` headers are overridden at the Vercel dashboard edge layer, finding #1 should be re-verified with `curl -I https://facelab-alpha.vercel.app`.
   - Any changes to `globals.css` tokens, `navigation.ts` arrays, or `router.tsx` paths require re-running the targeted invariant tests above immediately.
