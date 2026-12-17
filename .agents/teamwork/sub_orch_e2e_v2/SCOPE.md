# Scope: E2E Testing Track — Opaque-Box 4-Tier Suite (`sub_orch_e2e_v2`)

## Milestone Objective
Build the independent, requirement-driven, opaque-box 4-tier E2E test infrastructure and test suite derived from `ORIGINAL_REQUEST.md` and `PROJECT.md § Feature Inventory` (Features #1–#30), culminating in `TEST_INFRA.md` and `TEST_READY.md` at project root.

## Owned Files (EXCLUSIVE WRITE OWNERSHIP — Worker/Test-Writer MUST ONLY touch these files)
- `/home/antigravity/Forestnut/PSL-rating/TEST_INFRA.md`
- `/home/antigravity/Forestnut/PSL-rating/TEST_READY.md` (publish ONLY after the E2E suite passes this track's own verification gate!)
- `/home/antigravity/Forestnut/PSL-rating/apps/web/e2e/suite/**` (all files inside this new isolated directory):
  - `vitest.suite.config.ts` (isolated Vitest config so `pnpm test` is unaffected and Final Milestone can run `--tier` / individual tier files cleanly)
  - `helpers/**` (strictly typed contract helpers, runtime/SSR helpers, Chrome CDP browser harness helpers — NO broken static imports of not-yet-created M2–M6 files; use dynamic `fs`/runtime/dynamic-import verification so `pnpm typecheck`, `pnpm lint`, and `pnpm format:check` pass 100% immediately!)
  - `tier1-*.test.ts` — **Tier 1: Feature Coverage** (≥5 isolated happy-path tests per major feature area across all 10 areas below → ≥50 tests)
  - `tier2-*.test.ts` — **Tier 2: Boundary & Corner Cases** (≥5 edge/boundary/negative tests per major feature area across all 10 areas → ≥50 tests)
  - `tier3-*.test.ts` — **Tier 3: Cross-Feature Pairwise Combinations** (≥15 realistic cross-feature integration tests covering key pairwise interactions)
  - `tier4-*.test.ts` — **Tier 4: Real-World End-to-End Application Scenarios** (≥8 realistic multi-step user, moderator, and admin journeys)
  - `browser-e2e.mjs` — Real headless Chrome (`/usr/bin/google-chrome` via CDP) E2E verification script against a local `vite preview` server testing desktop (`1440×900`) and mobile (`390×844`, `375×812`) viewports, zero uncaught page/console errors, zero horizontal scroll overflow, real interactive DOM checks (landing CTAs, auth form, nav switching, EN/PL toggle, AI tabs, Community tabs, invite preview), and writing screenshots to a temporary directory (cleaned up or outside repo).

## Forbidden Files (DO NOT TOUCH)
- All source code under `apps/web/src/**`, `packages/**`, `services/**`, `supabase/**`, `.github/**`, `vercel.json`, `apps/web/index.html`, `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/tests/**`, `apps/web/e2e/datasets/**`, `apps/web/e2e/support/**`, `apps/web/e2e/synthetic/**`
- `PROJECT.md` (Project Orchestrator)

## 10 Major Feature Areas (Mandatory Coverage in Tiers 1 & 2, derived from `ORIGINAL_REQUEST.md` + `PROJECT.md § Feature Inventory`)
1. **Landing Page & Commercial Onboarding** (`/` & `/welcome`, 3D biometric hero, 4-pillar showcase, beginner 3-step flow, $0-free transparent value prop with no `"Cloud Pro (Planned)"`, public SEO metadata)
2. **Auth, Accounts & Prod-vs-Local Modes** (`/auth`, `/account`, `appMode.ts`, `?next=` redirect preservation, Email/Magic Link/OAuth, 18+ GDPR Art. 9 consent, Local Sandbox fallback, Dev Role Switcher disabled in Prod)
3. **RBAC, Moderation & Admin Panel** (`/admin`, `profiles` privileged column protection, `private.*` helpers, Admin/Mod RPCs, audit logs, auto-quarantine on `minor_suspected`, last-admin lock)
4. **Face Analysis Engine `1.0.0`, Calibration & Visual Cues** (`ENGINE_VERSION = "1.0.0"`, `computeAnalysis`, fixed front metrics & Farkas `bySex` bands, 2D mirrored symmetry, trichion-free MFI, Cheek-to-Jaw taper, CIE Lab ROI visual cues, version-locked `CalibrationModel`, `eval:london` parity)
5. **3D Face Studio & Live Camera / Video Scan** (`FaceMesh3D` v2 WebGL2 + Canvas2D fallback, `CANONICAL_FACE_TRIANGLES`, `stabilizeLandmarkFrames`, `GuidedCamera` `VIDEO` mode, `VideoScanImport`, `vercel.json` `camera=(self)`, MediaPipe `0.10.35` pin)
6. **Unified Zero-Cost AI Studio** (`/ai`, `/facegpt`, `/analysis/:id/ai`, Analysis Assistant + Whole-Appearance Glow-Up Coach, 7 pillars, hex color-season palette, 1-click routine sync, free-tier BYOK presets, zero paid services)
7. **Looksmaxing Social Platform** (`/community`: Feed, embed-first Reels, Forum + FTS + solved reply, Bilingual Guides + step checklists, Curated Products + reviews, quota triggers, zero fake social posts/reviews)
8. **Shareable Invite Links & Friend Groups** (`/invite/:token`, `preview_rating_set_invite`, `/groups`, `/rate`, post-login redirect completion, Copy Link/Web Share/QR, member profiles & owner kick, `storage.download()` + `URL.revokeObjectURL` RLS invariant, zero raw SQL in UI)
9. **Mobile Responsiveness, Accessibility, Contrast & Localization Invariants** (6-destination IA, 320px/375px/390px/768px/1280px/1440px, WCAG AA ≥4.5:1 across 3 themes, no `opacity: 0.x` in `globals.css`, no raw `<select>`/`type="file"`, plain-language default views, `DEFAULT_LOCALE = "en"` + EN/PL parity, zero-photo SVG share card, Dashboard TrendChart 0–100 scale, SSR safety)
10. **Idempotent DB Migrations & Automated CI/Release Workflows** (100% idempotent legacy + new SQL migrations, double-run idempotency gate in `supabase/tests/run.sh`, isolated per-test DBs, `supabase-migrations.yml`, `local-release.yml`, `ci.yml`, `.gitignore` `.agents/`)

## Non-Negotiable Quality Standards & Coordination Note
- **Concurrent coordination**: `M1` is running `pnpm install --frozen-lockfile` in parallel. Wait briefly or check `[ -d node_modules ]` before executing `pnpm` checks (do NOT run `pnpm install` yourself while M1 owns it; once `node_modules` exists, run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, and verify the E2E suite runner executes cleanly!).
- **Zero tautologies / zero vacuous skips**: Every assertion for not-yet-implemented M1–M6 requirements MUST genuinely assert the required behavior (failing meaningfully today when features are absent, and passing genuinely once M1–M6 are implemented). NEVER write `if (!exists) return;` or `expect(true).toBe(true)`.
- **Zero regressions to repo checks**: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, and `pnpm test` MUST remain green with your E2E files present (since `vitest.suite.config.ts` isolates the E2E suite from `pnpm test`).
- **Strict AND Gate**: 2 Reviewers (`APPROVE`) + 2 Challengers (`APPROVE`/`PASS`) + 1 Forensic Auditor (`CLEAN`) — publish `TEST_READY.md` ONLY upon passing gate (note: for this track, test suite compiles, lints, formats, typechecks, executes via `vitest.suite.config.ts` producing real meaningful test results without crashes/syntax errors, and has zero tautologies/cheats!).
