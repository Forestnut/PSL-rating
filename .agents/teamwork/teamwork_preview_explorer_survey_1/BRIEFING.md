# BRIEFING — 2026-12-13T14:58:00Z

## Mission
Read-only comprehensive survey of the FaceLab codebase (`apps/web`, `packages/*`, configs, tests), UI/UX audit, `faceiqlabs.com` competitor benchmark, and 3D/animation/video-scan feasibility to inform full commercial product transformation.

## 🔒 My Identity
- Archetype: explorer
- Roles: explorer, synthesizer
- Working directory: /home/antigravity/Forestnut/PSL-rating
- State folder: /home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_1
- Original parent: a449742af3c5236f04003d040ff728e2
- Milestone: Survey & Discovery

## 🔒 Key Constraints
- Read-only investigation — do NOT implement or modify project source files
- Write reports/state ONLY inside own `.agents/teamwork/teamwork_preview_explorer_survey_1/` folder
- Focus on frontend codebase, UI/UX, routes/navigation, theme/design system, test invariants, competitor benchmark (`faceiqlabs.com`), and visual/3D/animation/video feasibility
- Leave backend/Supabase schema & scoring engine internals to peer explorer

## Current Parent
- Conversation ID: a449742af3c5236f04003d040ff728e2
- Updated: 2026-12-13T14:58:00Z

## Investigation State
- **Explored paths**:
  - Root: `package.json`, `pnpm-workspace.yaml`, `vercel.json`, `eslint.config.mjs`, `.gitignore`, `.prettierignore`, `.github/workflows/ci.yml`
  - Web config/styles: `apps/web/package.json`, `index.html`, `vite.config.ts`, `tailwind.config.ts`, `tsconfig.json`, `scripts/sync-mediapipe.mjs`, `src/styles/globals.css`, `src/styles/glass.css`, `src/router.tsx`
  - Layout & UI: `AppShell`, `TopNav`, `BottomNav`, `MoreMenu`, `AppProviders`, `Page`, `CommandPalette`, `AnalysisSwitcher`, `MetricDetailDrawer`, `BrandMark`, `navigation.ts`, `navIcons.ts`, `Glass`, `Button`, `DataViz`
  - All 16 top-level pages + all 10 `/analysis/:id/*` pages + `GuidedCamera`, `Onboarding`, `ScanOverlay`, `ImageActions`, `FaceStage`, `FaceMesh3D`, `ParameterList`, `AnalysisCard`, `InteractiveResultCard`, `AIOffCard`, `AiSettings`, `AppearanceSettings`
  - Libs/Domain contracts: `lib/i18n.ts`, `lib/shortcuts.ts`, `lib/theme.ts`, `lib/cloud.ts`, `lib/detection.ts`, `ai/client.ts`, `store/analysis.ts`, `packages/ai/src/catalog.ts`, `packages/domain/src/analysis/compute.ts`, `snapshots.ts`, `geometry/mesh3d.ts`, `geometry/mesh3dTriangles.ts`
  - Tests: `controls.test.tsx`, `contrast.test.ts`, `plain-language.test.tsx`, `share-card.test.ts`, `shortcuts.test.tsx`, `dependency-pin.test.ts`, `index-html.test.ts`, `landing-legal.test.tsx`, `i18n.test.ts`, `render.test.tsx`, `ux-polish.test.tsx`, `community-hub.test.tsx`, `groups.test.tsx`, `guides.test.tsx`, `progress-tracker.test.tsx`, `public-share.test.tsx`, `ai-off.test.tsx`, `face-mesh-3d.test.tsx`, `guided-camera.test.tsx`, `scan-flow.test.tsx`, `compare-consistency.test.tsx`, `theme.test.ts`, `e2e/synthetic/routes.e2e.ts`, `e2e/synthetic/third-party.e2e.ts`
- **Key findings**:
  - Critical production bug: `vercel.json:57` sets `Permissions-Policy: camera=()` blocking live camera/video scan on Vercel.
  - Critical chart bug: `Dashboard.tsx:150,238` plots 0–100 `summary.overall` onto `<TrendChart yMax={10}>`, clipping every point off-canvas.
  - Broken prod AI: `apps/api` not deployed on Vercel -> FaceGPT & AI Insights always fall into `AIOffCard`.
  - 27 fragmented routes, 9-item `CONFIG_NAV`, 17+ unlocalized pages, static stub `Community.tsx`, non-link group codes + raw SQL error UI in `Groups.tsx`, invalid `bg-surface/50` class in `Settings`/`Library`, `noindex` in `index.html`, `.agents/` missing from `.gitignore`.
  - Strict test invariants cataloged (`contrast.test.ts` bans `opacity: 0.x` in `globals.css` & `text-faint/\d+`; `controls.test.tsx` bans raw `<select>`/`type="file"`; `dependency-pin.test.ts` pins only `@mediapipe/tasks-vision@0.10.35`).
  - Lazy-loaded vanilla Three.js WebGL + MediaPipe `VIDEO`-mode guided sweep scan are both cleanly feasible.
- **Unexplored areas**:
  - `supabase/migrations/*`, `apps/api/src/*`, `packages/domain/src/scoring/*` (intentionally scoped to peer backend/domain explorer).
  - Live `pnpm test`/`pnpm build` execution (fresh checkout without `node_modules`).

## Key Decisions Made
- Completed full read-only frontend/UX/competitor/feasibility survey and synthesized into `handoff.md`.

## Artifact Index
- `.agents/teamwork/teamwork_preview_explorer_survey_1/DISPATCH.md` — Recorded parent dispatch
- `.agents/teamwork/teamwork_preview_explorer_survey_1/progress.md` — Liveness log (completed)
- `.agents/teamwork/teamwork_preview_explorer_survey_1/handoff.md` — Complete 5-component survey report
