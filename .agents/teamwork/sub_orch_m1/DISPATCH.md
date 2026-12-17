# M1 Sub-Orchestrator Dispatch (`sub_orch_m1`)

- **Parent Orchestrator**: `a449742af3c5236f04003d040ff728e2`
- **Milestone**: M1 — Foundation: Repo Hygiene, Infra Fixes, Idempotent Supabase Migrations, RBAC/Social DB Schema & CI Automation (Features #1–#8)
- **Working Directory**: `/home/antigravity/Forestnut/PSL-rating`
- **State Folder**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/sub_orch_m1`
- **Original Request**: `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md`
- **Architecture Plan**: `/home/antigravity/Forestnut/PSL-rating/PROJECT.md`

## Deliverables Checklist (Features #1–#8)
1. **Git Branch & Workspace Bootstrap**: Feature branch `feat/facelab-v2-platform` from `main`, `.agents/` added to `.gitignore`, `pnpm install --frozen-lockfile` (keeping `@mediapipe/tasks-vision@0.10.35` pin intact).
2. **Production Infra Fixes**: `vercel.json` `Permissions-Policy` (`camera=(self)`), `apps/web/index.html` remove `noindex, nofollow` (preserving `index-html.test.ts`).
3. **100% Idempotent Legacy Migrations + `supabase/config.toml`**: Rewrite `20261205000000_comparisons.sql`, `20261206000000_shared_sets.sql`, `20261207000000_limits_and_account_deletion.sql` with idempotent DDL, missing FK indexes, `(select auth.uid())` + `to authenticated`, revoke execute from `public, anon` on `SECURITY DEFINER` helpers, plus `supabase/config.toml`.
4. **New Idempotent Migrations (`PROJECT.md` Interface Contracts §1)**:
   - `20261214000000_profiles_rbac_admin.sql`
   - `20261215000000_social_feed_and_reels.sql`
   - `20261216000000_forum_guides_products.sql`
   - `20261217000000_seed_guides_and_products.sql`
5. **Postgres Test Suite & CI Automation**:
   - Upgrade `supabase/tests/stub.sql`, `supabase/tests/run.sh` (double-run idempotency gate + per-test isolated cloned DBs), `supabase/tests/shared_sets.test.sql`.
   - Create `supabase/tests/rbac_admin.test.sql` and `supabase/tests/social_platform.test.sql`.
   - Update `.github/workflows/ci.yml` (`sudo apt-get update`).
   - Create `.github/workflows/supabase-migrations.yml` and `.github/workflows/local-release.yml`.
   - Update `docs/cloud-setup.md` and create bilingual PL+EN `docs/migrations-setup.md`.
