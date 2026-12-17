# Dispatch Log — M1 (`sub_orch_m1_v2`)

## Incoming Dispatch — 2026-12-13T18:18:51Z
- **From**: Project Orchestrator (`75d47b44a7368cf5325c9bfdd53ca737`)
- **Milestone**: M1 — Foundation: Infra, Idempotent Migrations, RBAC/Social Schema & CI Automation
- **State Folder**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/sub_orch_m1_v2`
- **Repo Root**: `/home/antigravity/Forestnut/PSL-rating`
- **Scope File**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/sub_orch_m1_v2/SCOPE.md`
- **Original Request**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md`
- **Master Plan**: `/home/antigravity/Forestnut/PSL-rating/PROJECT.md`
- **Survey Reference**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_3/handoff.md`
- **Features Assigned**: Features #1–#8 from `PROJECT.md`
  1. `.gitignore` hygiene (add `.agents/`)
  2. `vercel.json` `Permissions-Policy` `camera=(self)` fix
  3. `apps/web/index.html` remove `<meta name="robots" content="noindex, nofollow" />` while keeping `index-html.test.ts` green
  4. 100% idempotent legacy SQL migrations (`20261205000000`, `20261206000000`, `20261207000000`) + FK indexes + `(select auth.uid())` + `SECURITY DEFINER` execute revokes + `supabase/config.toml`
  5. Automated Supabase DB migration CI/CD (`.github/workflows/supabase-migrations.yml`) + `.github/workflows/ci.yml` `apt-get update` fix + `docs/cloud-setup.md` + bilingual `docs/migrations-setup.md`
  6. Local Testing Edition GitHub Release workflow (`.github/workflows/local-release.yml`)
  7. RBAC & Admin DB schema (`20261214000000_profiles_rbac_admin.sql`) + `supabase/tests/stub.sql` + upgraded `supabase/tests/run.sh` (double-run idempotency gate + isolated per-test DBs) + `shared_sets.test.sql` + `rbac_admin.test.sql`
  8. Social Platform DB schema (`20261215000000_social_feed_and_reels.sql`, `20261216000000_forum_guides_products.sql`, `20261217000000_seed_guides_and_products.sql`) + `social_platform.test.sql`
- **Constraints**: Zero paid services; never commit or push yet; strict exclusive file ownership (`SCOPE.md`); never skip Forensic Auditor; DISPATCH-ONLY orchestrator.
