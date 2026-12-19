# Project: FaceLab (`Forestnut/PSL-rating`) Commercial Transformation

## Architecture
FaceLab is a zero-cost ($0/month on Vercel + Supabase Free Tier), privacy-first, bilingual (EN/PL, `DEFAULT_LOCALE = "en"`) looksmaxing & facial analysis platform built as a pnpm monorepo:
- **`packages/domain` (`@facelab/domain`)**: Pure, deterministic TypeScript anthropometry & AI coaching core (zero DOM/fetch imports). Houses Engine `1.0.0` (51+ landmarks, 93+ metrics with Farkas `bySex` front/angularity ranges, 2D mirrored bilateral symmetry, trichion-free Morphological Facial Index, Cheek-to-Jaw adiposity taper, canonical 468-vertex MediaPipe triangle topology, multi-frame similarity-aligned landmark stabilization, CIE Lab ROI visual cue math, version-locked calibration models, and pure bilingual deterministic Analysis Assistant + Whole-Appearance Glow-Up Coach).
- **`packages/ai` (`@facelab/ai`)**: Shared AI provider catalog (including zero-cost free-tier BYOK presets: Google Gemini Free Tier, Groq Free Tier, OpenRouter `:free`, and Local Ollama) and prompt contracts.
- **`apps/web` (`@facelab/web`)**: Vite 8 + React 19 + React Router 7 + Tailwind CSS 3 + `motion` 12 + Zustand 5 + `@mediapipe/tasks-vision@0.10.35` (exact pin) + `@supabase/supabase-js`.
  - **Dual Deployment Mode (`appMode.ts`)**:
    - `VITE_APP_MODE=production` (Vercel default when cloud env is configured): Public flagship Landing Page at `/` (interactive 3D WebGL2 biometric head, 4-pillar showcase, beginner-friendly onboarding, surpassing `faceiqlabs.com`), auth-first app & social workspace (`/auth` with `?next=` deep-link return), Dev Role Switcher strictly excluded.
    - `VITE_APP_MODE=local` (local dev, Vitest offline, GitHub Release Local Edition): Frictionless local-first workspace + Local Sandbox fallback for social/admin features + local AI + Dev Role Switcher for testing RBAC locally.
  - **Consolidated 6-Destination Information Architecture**: `Home` (`/` or `/app`), `Scan` (`/new`), `Analyses` (`/history`, `/compare`, `/analysis/:id`), `AI Studio` (`/ai`, aliasing `/facegpt` & `/analysis/:id/ai`), `Community` (`/community` — Feed, Reels/Videos, Forum, Guides, Curated Products + `/groups` & `/invite/:token`), `Progress` (`/progress`), plus TopNav Account Pill (`/account`, `/admin` for Mod/Admin, `/settings` with Advanced Lab).
  - **3D & Live Camera/Video Pipeline**: Native zero-dependency 60fps WebGL2 renderer (`mesh3dWebgl.ts`, automatic Canvas2D fallback & SSR guard) with Textured / Studio Clay / Symmetry Heatmap / Wireframe modes, 3D metric overlays, and 9:16 `MediaRecorder` clip export; dedicated MediaPipe `VIDEO`-mode (`detectForVideo`) live guided multi-angle sweep (Front + 3/4 + Side) with blendshape expression guard & 8-frame median stabilization; client-side `.mp4/.webm/.mov` uploaded video best-frame extraction.
  - **3-Tier Zero-Cost AI Studio**: Tier 0 always-on deterministic client-side intelligence + pixel ROI visual audit + Halo/Failo `simulate()` sensitivity + EN/PL NLU chat + 7-pillar Whole-Appearance Glow-Up Coach (with 60s intake & hex color-season palette + 1-click `useRoutineStore` sync); optional Tier 1 Chrome built-in AI; optional Tier 2 free-tier BYOK/Ollama.
- **`supabase/`**: 100% idempotent PostgreSQL migrations, `private.*` security-definer RBAC helpers (`user` / `moderator` / `admin`), anti-privilege-escalation triggers & column revokes, hardened Admin/Mod RPCs, GDPR Art. 9 18+ consent ledger, shareable `/invite/:token` preview RPC, full Social Platform tables (Feed, embed-first Reels, Forum with FTS, Bilingual Guides & Progress, Curated Products & Reviews, quota triggers, idempotent catalog seed), isolated Postgres RLS + double-run idempotency test suite (`supabase/tests/run.sh`), and automated GitHub Actions deployment (`.github/workflows/supabase-migrations.yml`).

### Data Flow
1. **Scan → Engine → Visual Cues → AI Studio**: Photo / Live `VIDEO` sweep / Uploaded Video → MediaPipe `0.10.35` (`detectLandmarks` / `detectForVideo` + `stabilizeLandmarkFrames`) → `@facelab/domain` Engine `1.0.0` `computeAnalysis` + Canvas CIE Lab ROI `extractVisualCues` → WebGL2 `FaceMesh3D` v2 + `AnalysisAssistant` + `AppearanceCoach` → IndexedDB (`analyses`, `routines`, `coachProfile`).
2. **Auth → RBAC → Social & Groups**: Supabase Auth (Email/Password, Magic Link, Google OAuth) → single global `useAuthStore` (`public.profiles` + `role` + `status`) → RLS-enforced Supabase tables/RPCs (or automatic Local Sandbox fallback in `local` mode). Private group photos strictly fetched via RLS-checked `storage.download()` with `URL.revokeObjectURL` cleanup.
3. **CI/CD**: Push/PR → `.github/workflows/ci.yml` (`lint`, `format:check`, `typecheck`, `test`, `build`, Postgres `supabase/tests/run.sh` with double-run idempotency) → merge to `main` triggers Vercel production deploy and `.github/workflows/supabase-migrations.yml` (`supabase/setup-cli` + `supabase link` + `supabase db push`); tagged/manual `.github/workflows/local-release.yml` packages the Local Testing Edition.

## Feature Inventory
Every feature from `ORIGINAL_REQUEST.md` and all 3 Survey Explorer reports is assigned a milestone below (zero unassigned features):

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| 1 | Repo `.gitignore` hygiene | Add `.agents/` to `.gitignore` so agent metadata is never committed | M1 | original, survey_1 |
| 2 | Production camera header fix | Fix `vercel.json:57` `Permissions-Policy` from `camera=()` to `camera=(self)` so live/3D camera works on Vercel | M1 | survey_1, survey_3 |
| 3 | Public SEO metadata fix | Remove `<meta name="robots" content="noindex, nofollow">` from `apps/web/index.html:7` while preserving `index-html.test.ts` | M1 | survey_1, survey_3 |
| 4 | Idempotent legacy SQL migrations (`42P07` fix) | Make `20261205000000`, `20261206000000`, `20261207000000` 100% idempotent, add FK indexes, `(select auth.uid())` RLS hardening, revoke `PUBLIC`/`anon` execute on `SECURITY DEFINER` helpers, add `supabase/config.toml` | M1 | original #3, survey_3 |
| 5 | Automated Supabase DB migration CI/CD | Add `.github/workflows/supabase-migrations.yml` (`supabase/setup-cli`, `link`, `dry_run`, `repair_legacy`, `db push`) + `ci.yml` `apt-get update` fix + bilingual setup guide for 3 GitHub Secrets | M1 | original #3, survey_3 |
| 6 | Local Testing Edition GitHub Release workflow | Add `.github/workflows/local-release.yml` to build & publish `VITE_APP_MODE=local` testing archive on tag/dispatch | M1 | original #5, survey_3 |
| 7 | RBAC & Admin DB schema + RLS tests | Add `20261214000000_profiles_rbac_admin.sql` (`profiles`, `biometric_consents`, `moderation_reports`, `admin_audit_logs`, `private.*` helpers, anti-escalation trigger/revoke, Admin/Mod RPCs, `preview_rating_set_invite`) + `rbac_admin.test.sql` + double-run idempotency gate in `run.sh` | M1 | original #4, #5, survey_3 |
| 8 | Social Platform DB schema + catalog seed | Add `20261215000000_social_feed_and_reels.sql`, `20261216000000_forum_guides_products.sql`, `20261217000000_seed_guides_and_products.sql` + `social_platform.test.sql` (zero paid storage/services, quota triggers) | M1 | original #7, survey_3 |
| 9 | Engine `1.0.0` London calibration & metric fixes | Fix 5 broken front metrics (`midfaceRatio` using `labrale.superius`, 2D mirrored `symmetry`, `brow.medial/lateral` + `browEyeHeight`, `malarProjection`/Cheek-to-Jaw taper, `morphologicalFaceIndex`), add Farkas `bySex` front/angularity bands, fix `chinShare` & deduplicate `psl` weights, trichion reliability discount, add `scores-1.0.0.json` golden lock | M2 | original #2, survey_2 |
| 10 | Deterministic CIE Lab ROI visual cues & prototype proximity | Pure pixel ROI analysis (`skinUniformity`, `skinClarity`, `underEyeContrast`, `facialContrast`, `undertone`) + `harmony.prototypeProximity` + canvas ROI extractor (`lib/visualCues.ts`) | M2 | original #2, #7, survey_2 |
| 11 | `eval:london` parity & version-locked calibration | Align `detect.html`/`london.exp.ts` with Pass 2 crop-refine + Pass 3 mirror TTA, print diagnostic top/bottom metric correlations & sex stats, version-lock `CalibrationModel.engineVersion`, upgrade `fit_calibration.py` with sex-specific CV `r` | M2 | original #2, survey_2 |
| 12 | Canonical 468-pt 3D topology & multi-frame landmark stabilization | Static `CANONICAL_FACE_TRIANGLES` in `mesh3dTopology.ts` + `stabilizeLandmarkFrames()` similarity-aligned trimmed median in `stabilize.ts` | M2 | original #7, survey_2 |
| 13 | MediaPipe `VIDEO`-mode runner & uploaded video scanner | Dedicated `runningMode: "VIDEO"` runner (`videoDetection.ts`, pinned `@mediapipe/tasks-vision@0.10.35`) + client-side `.mp4/.webm/.mov` best-frame scanner (`videoScanner.ts`) | M2 | original #7, survey_1, survey_2 |
| 14 | Pure bilingual Dual AI Domain & free-tier provider catalog | Deterministic `analysisAssistant.ts` (face shape, visual cues audit, Halo/Failo `simulate()` sensitivity, 12-intent EN/PL NLU chat) + `appearanceCoach.ts` (7 whole-appearance pillars, color-season hex swatches, 30/90-day roadmap) + free-tier BYOK presets in `packages/ai` | M2 | original #7, #8, survey_2 |
| 15 | Production vs Local mode system (`appMode.ts`) | Clean `VITE_APP_MODE=production|local` separation with automatic safe default, auth-first production routing, and dev-only Local Role Switcher | M3 | original #5, survey_3 |
| 16 | Global Auth Store & Account Service | Single `useAuthStore`, Email/Password + Magic Link + Google OAuth, `?next=` redirect preservation, profile/avatar upload, 18+ GDPR Art. 9 consent, multi-bucket account wipe | M3 | original #4, #5, survey_3 |
| 17 | Admin/Mod, Social Feed/Reels, Forum, Guides/Products & Invite Link Services | Complete `apps/web/src/lib/social/*` client services with Supabase RLS + rich Local Sandbox fallback; `sharedSets.ts` upgraded with member profiles, owner kick, direct photo upload, invite links while strictly preserving `storage.download()` RLS invariant; `coachProfile.ts` store | M3 | original #5, #7, survey_1, survey_3 |
| 18 | Modern Design System polish & CSS bug fixes | Fix undefined `bg-surface/50` (`Settings`, `Library`), replace hardcoded light-mode white inset shadows with theme-aware CSS vars, dark-luxury glass polish while strictly passing `contrast.test.ts` (WCAG AA ≥ 4.5:1 across all 3 themes, zero `opacity: 0.x` in `globals.css`) | M4 | original #4, #5, #6, survey_1 |
| 19 | Flagship Public Landing Page at `/` (surpassing `faceiqlabs.com`) | Interactive 3D WebGL2 biometric head hero, 4-pillar visual showcase, interactive ratio/before-after preview, community & AI preview, beginner 3-step flow, transparent $0-free value prop (remove `"Cloud Pro (Planned) / No checkout yet"`), clear Sign In / Get Started CTAs | M4 | original #4, #7, survey_1 |
| 20 | Streamlined Non-Chaotic Navigation & Mobile-First App Shell | Consolidate 27 sprawling routes into 6 crisp destinations, responsive TopNav + localized BottomNav + clean drawer + TopNav account/role pill, Auth-gated production routes (`RequireAuth`), beginner-friendly layout eliminating text walls & empty voids | M4 | original #5, #6, survey_1, survey_3 |
| 21 | Dashboard TrendChart bug fix & clean App Home | Fix `<TrendChart yMax={10}>` clipping on 0–100 `summary.overall`, beginner onboarding card, latest scan summary, glow-up streak, quick actions, full EN/PL | M4 | original #4, #6, survey_1 |
| 22 | Unified `/auth`, upgraded `/account` & RBAC `/admin` Panel | Full bilingual Sign In / Sign Up / Magic Link / OAuth / 18+ consent / onboarding, profile & avatar editor, and real `/admin` dashboard (KPIs, users/roles, report queue, content moderation, guide/product curation, audit logs) | M4 | original #4, #5, survey_3 |
| 23 | Full EN/PL localization & mobile polish for Settings/Library/Profiles/Progress/Legal/Share | Localize all core pages & shell (`BottomNav`, `CommandPalette`, `AnalysisSwitcher`, `Onboarding`, `Settings`, `Library`, `Profiles`, `Progress`, `PublicShare`), preserve `plain-language.test.tsx`, `controls.test.tsx`, `shortcuts.test.tsx`, `DEFAULT_LOCALE = "en"` | M4 | original #4, #5, #6, survey_1 |
| 24 | Next-Gen WebGL2 3D Face Analysis Studio (`FaceMesh3D` v2) | 60fps zero-dep WebGL2 renderer (Canvas2D fallback, SSR-safe), Textured / Studio Clay / Symmetry Heatmap / Wireframe modes, clickable 3D metric planes/arcs/callouts, camera presets, 9:16 `MediaRecorder` clip export, synced 3D Compare orbit | M5 | original #7, survey_1, survey_2 |
| 25 | Live 3D Camera Sweep & Uploaded Video Scan UI | Upgrade `GuidedCamera` to live `VIDEO` mode (HUD yaw/pitch/roll bubble level, lighting & distance check, blendshape neutrality, Front→3/4→Side multi-angle sweep + 8-frame stabilization) + `VideoScanImport` for `.mp4/.webm/.mov` + streamlined beginner-friendly `NewAnalysis` | M5 | original #7, survey_1, survey_2 |
| 26 | Mobile-friendly Analysis Studio pages & Visual Cues display | Fix mobile sticky `FaceStage` viewport hogging, fix dark-mode shadows in `Results`/`ParameterList`, surface ROI Visual Cues & Engine `1.0.0` calibration cleanly, full EN/PL across all `/analysis/:id/*`, `/history`, `/compare` pages, preserve zero-photo `ShareCard` | M5 | original #4, #5, #6, survey_1, survey_2 |
| 27 | Unified Zero-Cost AI Studio (`/ai`, `/facegpt`, `/analysis/:id/ai`) | Consolidate fragmented AI pages into 2-tab AI Studio: (a) Analysis Assistant (face shape, ROI skin/contrast audit, Halo/Failo sensitivity, EN/PL NLU chat) & (b) Whole-Appearance Glow-Up Coach (60s intake wizard, 7 pillars, hex color-season palette, 30/90-day roadmap with 1-click `useRoutineStore` sync) + optional Tier 1/2 free AI | M5 | original #7, #8, survey_1, survey_2 |
| 28 | Looksmaxing Social Platform UI (`/community`, `/post/:id`, `/forum/:id`, `/guides`) | Replace 1,325-line static stub with full live Social Hub: Feed (posts, before/after, scan shares, likes, comments, bookmarks, follow, report), Reels/Videos (embed-first YouTube Shorts/TikTok/Vimeo/direct/short-upload player), Forum (7 categories, FTS search, threads, replies, upvotes, solved), Bilingual Guides with step checklists, Curated Products with budget filters & community reviews | M6 | original #4, #5, #7, survey_1, survey_3 |
| 29 | Shareable Invite Links (`/invite/:token`) & Upgraded Friend Groups (`/groups`, `/rate`) | Rich `/invite/:token` preview card with post-login redirect completion, Copy Link + Web Share + SVG QR, remove raw SQL instructions from end-user UI, member `@username`/avatars, owner kick control, direct photo upload with visual thumbnail picker, full EN/PL `/groups` & `/rate` | M6 | original #4, #5, #7, survey_1, survey_3 |
| 30 | Opaque-box E2E Test Suite (Tiers 1–4) & Tier 5 Adversarial Hardening + Full CI/PR Verification | 4-tier requirement-driven E2E suite (`TEST_INFRA.md` → `TEST_READY.md`) + headless Chrome responsive/zero-error checks + Tier 5 adversarial challenger hardening + full `pnpm lint/format:check/typecheck/test/build` + Postgres `supabase/tests/run.sh` + clean PR/CI verification + Polish user handoff guide | E2E + Final | original #4, #8, survey_1, survey_3 |

## Milestones

| # | Name | Scope | Dependencies | Status |
|---|------|-------|-------------|--------|
| M1 | Foundation: Infra, Idempotent Migrations, RBAC/Social Schema & CI Automation | Features #1–#8 (`pnpm install`, `.gitignore`, `vercel.json`, `index.html`, all SQL migrations & Postgres RLS/idempotency tests, GitHub Actions migration & release workflows, setup docs) | none | DONE (PR #82 merged 2026-12-18) |
| M2 | Face Analysis Engine `1.0.0`, London Parity, Visual Cues, Video Pipeline & Pure AI Domain | Features #9–#14 (`packages/domain`, `packages/ai`, `services/ml`, `eval:london` parity, `detection.ts`, `visualCues.ts`, `videoDetection.ts`, `videoScanner.ts`) | M1 | IN PROGRESS (PR #84: midfaceRatio fix and 0.9.1 lock; London metric set, visual cues, parity, video and AI domain remain) |
| M3 | Auth Store, Prod vs Local Modes, RBAC/Admin & Social Client Services | Features #15–#17 (`appMode.ts`, `store/auth.ts`, `store/coachProfile.ts`, `lib/social/*`, `lib/sharedSets.ts` keeping `storage.download()`) | M1 | PLANNED |
| M5 | WebGL2 3D Face Studio, Live Camera & Video Scan, Analysis Pages & Unified AI Studio | Features #24–#27 (`mesh3dWebgl.ts`, `FaceMesh3D`, `FaceStage`, `ParameterList`, `GuidedCamera`, `VideoScanImport`, `NewAnalysis`, `History`, `Compare`, `pages/analysis/*`, `FaceGPT` + `components/ai/*`) | M2, M3 | PLANNED |
| M6 | Looksmaxing Social Platform UI & Shareable Invite Links | Features #28–#29 (`Community`, `components/social/*`, `Invite`, `Groups`, `Guides`, `Rate`) | M3 | PLANNED |
| M4 | Flagship Design System, Landing Page (`/`), Streamlined Shell, Router Integration, Auth/Account & Admin Panel | Features #18–#23 (styles, `AppProviders`, layout/nav shell, self-contained WebGL2 `HeroFace3D` & landing sections, `Welcome`, `Auth`, `Account`, `Admin`, `Dashboard` chart fix, `Settings`/`Library`/`Profiles`/`Progress`/`Privacy`/`Terms`/`PublicShare`, `router.tsx` wiring all M4/M5/M6 routes & lockstep nav/route tests) | M2, M3, M5, M6 | PLANNED |
| E2E | E2E Testing Track (Opaque-Box Tiers 1–4) | Feature #30 (part 1): `TEST_INFRA.md`, 4-tier requirement-driven test suite under `apps/web/e2e/suite/`, `TEST_READY.md` | none (parallel) | IN_PROGRESS (Tier 1 merged PR #83; Tiers 2–4 remain) |
| Final | Final Milestone: E2E Pass (Tiers 1–4), Adversarial Hardening (Tier 5) & Full CI/PR/Codex Hygiene | Feature #30 (part 2): Phase 1 sequential Tiers 1→2→3→4 100% pass (incl. headless Chrome), Phase 2 Tier 5 adversarial challenger hardening, full CI + Postgres RLS check, clean PR -> watch CI + resolve Codex AI comments -> merge to `main`, Polish summary | M4, M5, M6, E2E | PLANNED |

### Wave Schedule & Exclusive File Ownership Guarantee
- **Wave 1 (Parallel)**: `M1` ‖ `E2E Track` (zero shared files; `M1` runs `pnpm install --frozen-lockfile`).
- **Wave 2 (Parallel, after M1)**: `M2` ‖ `M3` (zero shared files).
- **Wave 3 (Parallel, after M2 & M3)**: `M5` ‖ `M6` (zero shared files; `M6` creates `pages/Invite.tsx` and updates `community-hub.test.tsx`/`groups.test.tsx`/`guides.test.tsx`; `M5` updates `face-mesh-3d.test.tsx`/`guided-camera.test.tsx`/`scan-flow.test.tsx`/`ai-off.test.tsx`/`compare-consistency.test.tsx`).
- **Wave 4 (after M5 & M6)**: `M4` wires `router.tsx`, `navigation.ts`, `AppShell`/`TopNav`/`BottomNav`/`MoreMenu`, design system CSS, `Welcome` (with self-contained `components/landing/HeroFace3D.tsx`), `Auth`/`Account`/`Admin`/`Dashboard`/remaining pages, and updates coupled nav/route tests (`landing-legal.test.tsx`, `public-share.test.tsx`, `shortcuts.test.tsx`, `ux-polish.test.tsx`, `community-hub.test.tsx` nav assertions, `routes.e2e.ts`) cleanly in one place.
- **Wave 5 (after M4 & E2E)**: `Final Milestone` (Phase 1 Tiers 1→2→3→4 → Phase 2 Tier 5 → PR/CI/Codex review & merge).

### Git, PR & Codex Review Hygiene
- **Zero paid services**: $0/month Vercel + Supabase Free Tier + Tier 0 client-side AI; never purchase anything or publish externally in the user's name.
- **Clean git commits**: `.agents/` is ignored via `.gitignore` (M1). Orchestration root files (`PROJECT.md`, `TEST_INFRA.md`, `TEST_READY.md`) remain local working files on disk for orchestration & Victory Audit and MUST NEVER be staged/committed into git PRs or `main`.
- **PR & Codex policy**: Create clean PR(s) from feature branch(es), wait for GitHub Actions CI (`check` + `database` jobs) to pass green, inspect PR review comments (including Codex AI suggestions), fix every valid issue, re-verify green CI, and merge into `main`.


## Interface Contracts

### 1. Database ↔ Client Services (`supabase/migrations/*` ↔ `apps/web/src/lib/social/*`)
- **Roles & Status Types**: `public.app_role = 'user' | 'moderator' | 'admin'`; `public.account_status = 'active' | 'suspended' | 'banned'`.
- **`public.profiles`**: `{ id, username, display_name, avatar_url, bio, role, status, status_reason, suspended_until, locale, goals, age_confirmed_18_plus, onboarding_completed, is_public, created_at, updated_at }`. Privileged columns (`role, status, status_reason, suspended_until`) are revoked from direct `UPDATE` by `authenticated`/`anon` and protected by trigger `protect_profile_privileged_columns`.
- **RBAC RPCs**:
  - `admin_set_user_role(p_target_user uuid, p_role public.app_role, p_reason text default null)`
  - `admin_set_user_status(p_target_user uuid, p_status public.account_status, p_reason text, p_suspended_until timestamptz default null)`
  - `admin_moderate_content(p_target_type text, p_target_id uuid, p_action text, p_reason text default null)`
  - `admin_resolve_report(p_report_id uuid, p_status text, p_resolution_note text default null)`
  - `admin_get_dashboard_stats() returns jsonb`
  - `admin_list_users(p_search text default null, p_role public.app_role default null, p_status public.account_status default null, p_limit int default 50, p_offset int default 0)`
- **Invite Link RPC**: `preview_rating_set_invite(p_code text) returns jsonb` (`{ valid, set_id, set_name, owner_username, owner_display_name, owner_avatar_url, member_count, expires_at, uses_remaining, already_member }`, executable by `anon` & `authenticated`).
- **Forum RPC**: `mark_forum_solution(p_thread_id uuid, p_reply_id uuid) returns void`.
- **Social Tables**: `social_posts`, `social_comments`, `social_likes`, `social_bookmarks`, `user_follows`, `forum_threads`, `forum_replies`, `forum_votes`, `curated_guides`, `user_guide_progress`, `curated_products`, `product_reviews`, `biometric_consents`, `moderation_reports`, `admin_audit_logs`.
- **Storage Buckets**: `photos` (existing private, RLS-checked via `storage.download()` ONLY!), `avatars` (public read, owner-folder write, ≤300KB), `social-media` (public read, owner-folder write, ≤8MB).

### 2. Domain Engine `1.0.0` ↔ Frontend 3D / Video / AI (`packages/domain` ↔ `apps/web`)
- `ENGINE_VERSION = "1.0.0"`.
- `CalibrationModel` includes `engineVersion: string`; `isCalibratedProfile(profile)` verifies `model.engineVersion === ENGINE_VERSION` (with updated `calibration-london.json` matching `1.0.0` schema/compatibility while preserving `calibration.test.ts`).
- `CANONICAL_FACE_TRIANGLES: readonly [number, number, number][]` exported from `@facelab/domain` (`geometry/mesh3dTopology.ts`).
- `stabilizeLandmarkFrames(frames: LandmarkFrameInput[]): StabilizedFrameResult` exported from `@facelab/domain` (`landmarks/stabilize.ts`).
- `computeVisualCues(samples: RoiLabSamples, sex?: Sex): VisualCueReport` exported from `@facelab/domain` (`analysis/visualCues.ts`), fed by `extractVisualCuesFromImage(...)` in `apps/web/src/lib/visualCues.ts`.
- `runAnalysisAssistant(input: AnalysisAssistantInput): AnalysisAssistantReport` and `answerAnalysisQuestion(input: AnalysisQuestionInput): AssistantReply` exported from `@facelab/domain` (`assistant/analysisAssistant.ts`).
- `buildAppearanceBlueprint(input: AppearanceCoachInput): AppearanceBlueprint` and `answerCoachQuestion(input: CoachQuestionInput): AssistantReply` exported from `@facelab/domain` (`assistant/appearanceCoach.ts`).

### 3. App Mode & Auth Store ↔ UI Shell & Pages (`M3` ↔ `M4`, `M5`, `M6`)
- `getAppMode(): "production" | "local"`, `isProductionMode(): boolean`, `isLocalMode(): boolean`, `isDevRoleSwitcherEnabled(): boolean` exported from `apps/web/src/lib/appMode.ts`.
- `useAuthStore` exported from `apps/web/src/store/auth.ts`: `{ initialized, status, session, user, profile, role, effectiveRole, isAdmin, isModerator, error, init, refreshProfile, signOut, setDevRoleOverride, consumePostLoginRedirect, setPostLoginRedirect }`.
- `useCoachProfileStore` exported from `apps/web/src/store/coachProfile.ts`.
- `apps/web/src/lib/social/{authService,adminService,feedService,forumService,catalogService,inviteService}.ts`: every service automatically uses Supabase when configured & signed in (or public reads) and seamlessly falls back to a deterministic Local Sandbox (`localStorage`/`idb`) in Local Mode with zero crashes in Node SSR (`typeof window === "undefined"`).

### 4. Routing & Navigation Contract (`M4` ↔ `M5`, `M6`)
- Canonical routes in `apps/web/src/router.tsx`:
  - `/` (auth-aware: Landing in `production` when signed out; App Home/Dashboard when signed in or in `local` mode)
  - `/welcome` (always Flagship Landing Page)
  - `/auth` (Sign In / Sign Up / Magic Link / OAuth / 18+ consent, supports `?next=...` and `?mode=signin|signup`)
  - `/app` (App Home / Dashboard)
  - `/new` (Scan: Photo Upload / Live 3D Camera Sweep / Uploaded Video Scan)
  - `/history`, `/compare`, `/analysis/:id/*` (Analyses & 3D Studio)
  - `/ai` (Unified AI Studio; `/facegpt` aliases/renders same Studio; `/analysis/:id/ai` opens Studio pre-bound to `:id`)
  - `/community` (Social Platform Hub: `?tab=feed|reels|forum|guides|products`), `/post/:postId`, `/forum/:threadId`, `/guides`
  - `/groups`, `/groups/:setId`, `/invite/:token`, `/rate`
  - `/progress`, `/account`, `/admin` (Mod/Admin only), `/settings`, `/profiles`, `/library`, `/share`, `/privacy`, `/terms`
- **Hard UI & CI Invariants (NON-NEGOTIABLE across ALL milestones)**:
  - `DEFAULT_LOCALE = "en"` (`apps/web/src/lib/i18n.ts`)
  - `@mediapipe/tasks-vision` strictly pinned to exact `"0.10.35"` (`dependency-pin.test.ts`)
  - WCAG AA ≥ 4.5:1 across `light`, `dark`, `warm` themes; NO `opacity: 0.x` in `globals.css`; NO `text-faint/\d+` or `text-muted/\d+`; NO `disabled:opacity` in `Button.tsx` (`contrast.test.ts`)
  - NO raw `<select` or `type="file"` outside `apps/web/src/components/ui/Controls.tsx` (`controls.test.tsx`)
  - NO developer jargon on default Settings/Library views (`plain-language.test.tsx`)
  - Zero-photo SVG share cards (`share-card.test.ts`)
  - `storage.download()` + `URL.revokeObjectURL` for group photos (`groups.test.tsx`)
  - Keyboard shortcut parity (`shortcuts.test.tsx`)
  - All React pages/components strictly Node-SSR safe (`typeof window === "undefined"` guards)

## Code Layout
```
/home/antigravity/Forestnut/PSL-rating/
├── .github/workflows/
│   ├── ci.yml                      # M1: lint, format, typecheck, test, build, Postgres RLS/idempotency
│   ├── supabase-migrations.yml     # M1: automated Supabase CLI db push + dry_run + repair_legacy
│   └── local-release.yml           # M1: Local Testing Edition GitHub Release packaging
├── supabase/
│   ├── config.toml                 # M1
│   ├── migrations/                 # M1: 20261205..20261207 (idempotent) + 20261214..20261217 (RBAC/Social/Seed)
│   └── tests/                      # M1: run.sh (double-run + isolated DBs), stub.sql, *.test.sql
├── packages/domain/src/            # M2: Engine 1.0.0, visualCues, stabilize, mesh3dTopology, assistant/*
├── packages/ai/src/                # M2: Free-tier BYOK presets
├── services/ml/fit_calibration.py  # M2: Sex-stratified CV r + engineVersion
├── apps/web/
│   ├── index.html                  # M1
│   ├── src/
│   │   ├── lib/
│   │   │   ├── appMode.ts          # M3
│   │   │   ├── detection.ts        # M2
│   │   │   ├── visualCues.ts       # M2
│   │   │   ├── videoDetection.ts   # M2
│   │   │   ├── videoScanner.ts     # M2
│   │   │   ├── sharedSets.ts       # M3
│   │   │   └── social/             # M3: auth/admin/feed/forum/catalog/invite services
│   │   ├── store/
│   │   │   ├── auth.ts             # M3
│   │   │   └── coachProfile.ts     # M3
│   │   ├── styles/                 # M4: globals.css, glass.css
│   │   ├── components/
│   │   │   ├── layout/             # M4: AppShell, TopNav, BottomNav, MoreMenu, RequireAuth, etc.
│   │   │   ├── landing/            # M4: HeroFace3D, PillarShowcase, etc.
│   │   │   ├── results/            # M5: mesh3dWebgl.ts, FaceMesh3D, FaceStage, ParameterList
│   │   │   ├── analysis/           # M5: GuidedCamera (VIDEO mode), VideoScanImport
│   │   │   ├── ai/                 # M5: AnalysisAssistantTab, AppearanceCoachTab, CoachIntakeWizard, etc.
│   │   │   └── social/             # M6: FeedTab, ReelsTab, ForumTab, GuidesTab, ProductsTab, InviteShareModal, etc.
│   │   ├── pages/
│   │   │   ├── Welcome/Auth/Account/Admin/Dashboard/Settings/Library/Profiles/Progress/Privacy/Terms/PublicShare # M4
│   │   │   ├── NewAnalysis/History/Compare/FaceGPT/analysis/*                                                    # M5
│   │   │   └── Community/Invite/Groups/Guides/Rate                                                               # M6
│   │   └── router.tsx              # M4
│   └── e2e/
│       ├── datasets/london.exp.ts  # M2
│       └── suite/                  # E2E Testing Track (Tiers 1–4)
└── vercel.json                     # M1: camera=(self)
```
