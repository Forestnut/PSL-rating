# Scope — E2E Testing Track (`sub_orch_e2e`)

## Owned Deliverables
1. `/home/antigravity/Forestnut/PSL-rating/TEST_INFRA.md` — Test infrastructure, runner commands, Chrome CDP headless strategy, isolated Vitest config, tier taxonomy, and environment notes.
2. `/home/antigravity/Forestnut/PSL-rating/apps/web/e2e/suite/**` — Complete isolated 4-tier opaque-box E2E test suite:
   - `vitest.suite.config.ts` — Dedicated Vitest configuration isolating E2E suite from `pnpm test`, supporting per-tier execution (`tier1`, `tier2`, `tier3`, `tier4`, and full suite).
   - Shared helpers (e.g., `helpers/contracts.ts`, `helpers/runtime.ts`, `helpers/browser.ts`) with strict TypeScript safety, zero broken static imports of concurrent M2–M6 files, and zero tautologies.
   - `tier1-*.test.ts` — **Tier 1: Feature Coverage** (≥5 tests per major feature area across all 10 feature areas in `PROJECT.md § Feature Inventory`, ≥50 tests total).
   - `tier2-*.test.ts` — **Tier 2: Boundary & Corner Cases** (≥5 tests per major feature area across all 10 feature areas, ≥50 tests total).
   - `tier3-*.test.ts` — **Tier 3: Cross-Feature Pairwise Combinations** (≥15 realistic cross-feature integration flows).
   - `tier4-*.test.ts` — **Tier 4: Real-World End-to-End Application Scenarios** (≥8 full multi-step user/moderator/admin journeys).
   - `browser-e2e.mjs` — Real headless Google Chrome (`/usr/bin/google-chrome` via CDP) E2E runner against built `vite preview` server verifying desktop (`1440×900`) and mobile (`390×844` / `375×812`) viewports, zero console/page errors, zero horizontal scroll overflow, real interactive DOM transitions (landing CTAs, auth form, nav switching, EN/PL toggle, AI tabs, Community tabs, invite preview), and screenshot capture to temp/artifact directory.
3. `/home/antigravity/Forestnut/PSL-rating/TEST_READY.md` — Published completion manifest with exact per-tier runner commands, coverage matrix, test counts, and Final Milestone execution protocol.

## 10 Major Feature Areas (Mandatory Coverage in Tiers 1 & 2)
1. **Landing Page & Commercial Onboarding** (`/` & `/welcome`, 3D biometric hero, 4-pillar showcase, beginner 3-step flow, $0 free value prop, public SEO metadata)
2. **Auth, Accounts & Prod-vs-Local Modes** (`/auth`, `/account`, `appMode.ts`, `?next=` redirect preservation, Email/Magic Link/OAuth, 18+ GDPR consent, Local Sandbox fallback, Dev Role Switcher Prod lock)
3. **RBAC, Moderation & Admin Panel** (`/admin`, `profiles` privileged column protection, `private.*` helpers, Admin/Mod RPCs, audit logs, auto-quarantine, last-admin lock)
4. **Face Analysis Engine `1.0.0`, Calibration & Visual Cues** (`ENGINE_VERSION = "1.0.0"`, `computeAnalysis`, fixed front metrics & `bySex` bands, 2D mirrored symmetry, trichion-free MFI, Cheek-to-Jaw taper, CIE Lab ROI visual cues, version-locked `CalibrationModel`, `eval:london` parity)
5. **3D Face Studio & Live Camera / Video Scan** (`FaceMesh3D` v2 WebGL2 + Canvas2D fallback, `CANONICAL_FACE_TRIANGLES`, `stabilizeLandmarkFrames`, `GuidedCamera` `VIDEO` mode, `VideoScanImport`, `vercel.json` `camera=(self)`, MediaPipe `0.10.35` pin)
6. **Unified Zero-Cost AI Studio** (`/ai`, `/facegpt`, `/analysis/:id/ai`, Analysis Assistant + Whole-Appearance Glow-Up Coach, 7 pillars, hex color-season palette, 1-click routine sync, free-tier BYOK presets, zero paid services)
7. **Looksmaxing Social Platform** (`/community`: Feed, embed-first Reels, Forum + FTS + solved reply, Bilingual Guides + progress checklists, Curated Products + reviews, SQL quota triggers, zero fake posts/reviews)
8. **Shareable Invite Links & Friend Groups** (`/invite/:token`, `preview_rating_set_invite`, `/groups`, `/rate`, post-login redirect completion, Copy Link/Web Share/QR, member profiles & owner kick, `storage.download()` + `URL.revokeObjectURL` RLS invariant, zero raw SQL in UI)
9. **Mobile Responsiveness, Accessibility, Contrast & Localization Invariants** (6-destination IA, 320px/375px/390px/768px/1280px/1440px, WCAG AA ≥4.5:1 across 3 themes, no `opacity: 0.x` in `globals.css`, no raw `<select>`/`type="file"`, plain-language default views, `DEFAULT_LOCALE = "en"` + EN/PL parity, zero-photo SVG share card, Dashboard TrendChart 0–100 scale, SSR safety)
10. **Idempotent DB Migrations & Automated CI/Release Workflows** (100% idempotent legacy + new SQL migrations, double-run idempotency gate in `supabase/tests/run.sh`, isolated test DBs, `supabase-migrations.yml`, `local-release.yml`, `ci.yml`, `.gitignore` `.agents/`)

## Non-Negotiable Quality Standards
- Compiles & passes `pnpm typecheck`, `pnpm lint`, `pnpm format:check` immediately even before M1–M6 complete.
- Never breaks `pnpm test` (strictly isolated via `vitest.suite.config.ts`).
- Zero tautological tests (`if (!exists) return` / vacuous skip-on-missing are FORBIDDEN). Every unimplemented M1–M6 test must fail meaningfully now and pass genuinely once implemented.
- Cleanly verified by 2 Reviewers (APPROVE) + 2 Challengers (PASS) + 1 Forensic Auditor (CLEAN).
