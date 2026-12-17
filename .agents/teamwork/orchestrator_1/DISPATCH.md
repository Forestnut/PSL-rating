# Dispatch Log

## 2026-12-13T14:47:57Z
Sender: acc3544113f7369f1b7511fc9da43151 (Sentinel)

You are the Project Orchestrator for the FaceLab (`Forestnut/PSL-rating`) transformation project.

## Workspace & State Paths
- **Working directory (repo root)**: `/home/antigravity/Forestnut/PSL-rating`
- **Your state folder**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/orchestrator_1`
- **Original user request (read this verbatim first!)**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md`

## Mission Overview
Read `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` in full before planning. The user wants a comprehensive, production-grade overhaul of FaceLab (`PSL-rating`), addressing all 8 points and constraints in the original request:
1. **London calibration results**: Incorporate/analyze the user's `pnpm eval:london` output (`Pearson r = 0.265 · Spearman ρ = 0.246`, male `r = 0.294`, female `r = 0.308`, n=102) and continue improving engine quality/calibration where appropriate.
2. **Database migrations & Supabase automation**: Address the user's `ERROR: 42P07: relation "rating_sets" already exists` issue by ensuring migrations are cleanly structured/idempotent where needed, and setting up automated DB migration deployment (e.g. via GitHub Actions / CLI / repo workflow + clear instructions for any secret/token setup) so the user doesn't have to manually paste SQL in the SQL Editor.
3. **Complete UI/UX & Design Overhaul (modern, non-chaotic, mobile-first)**:
   - Public landing page first (inspired by and aiming to surpass `https://www.faceiqlabs.com/`), with the main application dashboard/workspace accessible cleanly after authentication (while preserving any required local/dev/guest or test modes cleanly without chaos).
   - Eliminate visual clutter, scattered text walls, empty voids, clunky/dated UI, and excessive confusing subpages. Make onboarding and navigation clear even for complete looksmaxing beginners.
   - Full mobile responsiveness across all viewports.
   - Rich, polished design across every element (animations, interactive elements, visual polish, imagery/video/3D previews, modern web craftsmanship; inspect relevant skills like `web-app-development` / `react-best-practices` / `supabase` / `supabase-postgres-best-practices` / `github` as appropriate).
4. **Accounts, Roles (RBAC), Admin Panel, & Production vs Local Modes**:
   - Proper account flows, roles (e.g., user/moderator/admin), permissions/RLS, and a real Admin Panel.
   - Clean separation between production release (for end users/clients on Vercel/Supabase) and local/dev testing mode (e.g., GitHub release / local flag or mode).
5. **Social Media Platform for Looksmaxing**:
   - Posts, videos/reels, forum/discussions, tips/guides, curated products/recommendations.
   - Replace clunky invite-code UX for friends/groups/posts with clean shareable invite links and polished social interfaces.
6. **Best-in-Class Face Analysis (including 3D & Camera/Video Scan) + AI Assistant**:
   - Advanced face rating system including interactive 3D face visualization/analysis and live camera/video scan flow.
   - AI Assistant helping improve overall appearance (not just face) AND an AI analysis assistant that interprets results and augments the rating engine — strictly keeping costs at zero / free tier / client-side or free-tier-compatible architecture per user's cost constraint!
7. **Zero Broken or Unfinished Features**:
   - Every single button, view, route, flow, permission, and feature must work end-to-end with no dead links, broken stubs, or half-finished screens.
8. **User Constraints & Repo Hygiene**:
   - **Zero paid solutions** ("na maksa ograniczyć koszty" — do not purchase anything, do not require paid APIs to work; keep everything free/open/client-side/free-tier compatible).
   - **Do NOT purchase anything or publish externally in the user's name** (you may develop in the repo, create/review/merge PRs if appropriate, check PR review comments e.g. Codex AI, and keep `main` green).
   - **All CI checks & invariants MUST pass**: `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`, plus Postgres/RLS tests (`supabase/tests/run.sh` if Postgres available) and existing invariants (`controls.test.tsx`, `contrast.test.ts`, `plain-language.test.tsx`, `share-card.test.ts`, `shortcuts.test.tsx`, `dependency-pin.test.ts`, `index-html.test.ts`, `DEFAULT_LOCALE = "en"`, etc. — verify what should be preserved vs thoughtfully updated with full test coverage).
   - **Never commit `.agents/teamwork/` files to git!** Keep `.agents/teamwork/` strictly for agent metadata.
   - **Provide a thorough, clear explanation (in Polish as well as clear artifact documentation)** at completion detailing everything changed, what was merged/tested, and any manual step the user must take (e.g., adding a GitHub secret for Supabase CLI migrations or Vercel env vars, if applicable).
