# BRIEFING — 2026-12-13T14:55:00Z

## Mission
Deep read-only audit & architecture design for PSL-rating (FaceLab): Supabase schema/migrations/42P07 & CI automation, Auth/Accounts/RBAC/Admin & Prod vs Local modes, Social Platform & invite links, and CI/CD & VM tooling inventory.

## 🔒 My Identity
- Archetype: Explorer (`teamwork_preview_explorer_survey_3`)
- Roles: Read-only investigation, architecture synthesis, handoff report
- Working directory: `/home/antigravity/Forestnut/PSL-rating`
- State folder: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_3`
- Original parent: `a449742af3c5236f04003d040ff728e2`
- Milestone: Survey Phase 1

## 🔒 Key Constraints
- Read-only investigation — do NOT implement
- Write ONLY to own state folder (`DISPATCH.md`, `BRIEFING.md`, `progress.md`, `handoff.md`)
- Zero paid external services — pure Supabase Free Tier Postgres/RLS/Storage + local fallback
- Do NOT run full build/test suites yet — inspect configs and tool availability only
- Verify every observation with file paths and line numbers; test/check Supabase Postgres tooling carefully without breaking workspace

## Current Parent
- Conversation ID: `a449742af3c5236f04003d040ff728e2`
- Updated: 2026-12-13T14:55:00Z

## Investigation State
- **Explored paths**: `ORIGINAL_REQUEST.md`, `supabase/migrations/*`, `supabase/tests/*`, `supabase/email-templates/README.md`, `.github/workflows/ci.yml`, `vercel.json`, `.env.example`, `.gitignore`, `package.json`, `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/index.html`, `apps/web/src/lib/{cloud,supabase,account-validation,cloudPhotos,sharedSets,shareLink,i18n,routines,shortcuts}.ts`, `apps/web/src/pages/{Account,Groups,Community,Guides,Rate,Welcome,Dashboard,Progress,PublicShare,Privacy,Terms,Settings}.tsx`, `apps/web/src/pages/settings/{DataSettings,AboutSettings}.tsx`, `apps/web/src/router.tsx`, `apps/web/src/components/layout/{AppProviders,AppShell,TopNav,BottomNav,MoreMenu,navigation}.ts(x)`, `apps/web/src/components/analysis/{GuidedCamera,Onboarding}.tsx`, `apps/web/src/store/settings.ts`, `apps/web/tests/{cloud-config,groups,community-hub,index-html,dependency-pin,auth-errors,landing-legal,plain-language,shortcuts}.test.*`, `apps/api/src/{auth.guard,config}.ts`, `docs/{cloud-setup,deploy,commercial-architecture,decisions-before-release,architecture,README}.md`, `scripts/vercel-retention.sh`, `README.md`, VM tooling & `gh` metadata.
- **Key findings**:
  1. `42P07` triggered at `20261206000000_shared_sets.sql:13`; all 3 migrations are non-idempotent + missing FK indexes + exposed `SECURITY DEFINER` helpers + `shared_sets.test.sql` doesn't clean up `schema tests`.
  2. `gh secret list` shows unused `SUPABASE_DB_URL` (`2026-11-30`); automated GitHub Actions pipeline should use `supabase/setup-cli` + `supabase link` (IPv4-safe) with 3 secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`) + `repair_legacy` option.
  3. **Critical prod bug:** `vercel.json:57` sets `Permissions-Policy: camera=()`, blocking `GuidedCamera.tsx:145` on Vercel!
  4. Auth is fragmented across 3 pages with zero global store, no `profiles` table, no RBAC/admin, hardcoded EN in `Account`/`Rate`, no `?next=` redirect, no magic link/profile editing/18+ consent ledger.
  5. Social/Groups use raw 8-char invite codes (no `/invite/:token` links), no member names/avatars, no direct group upload; `Community.tsx` is static hardcoded content.
  6. VM has Node 22, pnpm 10, Chrome 158, Docker 29, `gh` (authed as `Forestnut`), passwordless `sudo`, but NO `psql`/`postgres`/`supabase` CLI preinstalled and restricted outbound DNS.
- **Unexplored areas**: Live remote Supabase schema/state on `mvykxkozrvbpammlubxj` (not accessible via MCP or VM DNS).

## Key Decisions Made
- Designed complete 4-migration idempotent Supabase Free Tier schema (`profiles` + private-schema RBAC + Admin RPCs + audit/reports/consents, Social Feed + embed-first Reels + quotas, Forum + Guides + Products + seed data).
- Proposed `VITE_APP_MODE=production|local` (keeping `pickCloudEnv` test invariants intact) + GitHub Release workflow for Local Testing Edition.

## Artifact Index
- `.agents/teamwork/teamwork_preview_explorer_survey_3/DISPATCH.md` — Dispatch log
- `.agents/teamwork/teamwork_preview_explorer_survey_3/BRIEFING.md` — Working memory
- `.agents/teamwork/teamwork_preview_explorer_survey_3/progress.md` — Liveness heartbeat
- `.agents/teamwork/teamwork_preview_explorer_survey_3/handoff.md` — Complete 5-component handoff report
