# Scope: M1 — Foundation: Infra, Idempotent Migrations, RBAC/Social Schema & CI Automation (`sub_orch_m1_v2`)

## Milestone Objective
Deliver Features #1–#8 from `/home/antigravity/Forestnut/PSL-rating/PROJECT.md` with 100% verified correctness, zero paid services, and full CI/Postgres verification.

## Owned Files (EXCLUSIVE WRITE OWNERSHIP — Worker MUST ONLY touch these files)
- `.gitignore` (add `.agents/` so agent metadata is never tracked)
- `vercel.json` (fix `Permissions-Policy` from `camera=()` to `camera=(self), microphone=(), geolocation=(), payment=()`)
- `apps/web/index.html` (remove `<meta name="robots" content="noindex, nofollow" />` while keeping `index-html.test.ts` 100% green)
- `.github/workflows/ci.yml` (add `sudo apt-get update` before `postgresql` install in `database` job; keep all existing checks intact)
- `.github/workflows/supabase-migrations.yml` (NEW: automated Supabase CLI deployment workflow on `push` to `main` touching `supabase/migrations/**` + `workflow_dispatch` with `dry_run` and `repair_legacy` inputs; concurrency group; runs `supabase/tests/run.sh` verify job before deploy; graceful step summary when secrets absent on push, explicit failure on manual dispatch; uses `supabase/setup-cli@v1`, `supabase link --project-ref "$SUPABASE_PROJECT_ID" --password "$SUPABASE_DB_PASSWORD"`, optional `supabase migration repair --status applied 20261205000000 20261206000000 20261207000000`, `supabase db push`)
- `.github/workflows/local-release.yml` (NEW: tag `v*` + `workflow_dispatch` workflow building `VITE_APP_MODE=local` Local Testing Edition archive and publishing GitHub Release artifact)
- `supabase/config.toml` (NEW: clean minimal Supabase CLI project config)
- `supabase/migrations/20261205000000_comparisons.sql` (make 100% idempotent, add FK index on `photos(owner_id)`, `to authenticated` + `(select auth.uid())` RLS initPlan caching)
- `supabase/migrations/20261206000000_shared_sets.sql` (make 100% idempotent fixing `42P07`, add missing FK indexes, `on conflict do nothing` in owner trigger, revoke `PUBLIC`/`anon` execute on `SECURITY DEFINER` helpers, `to authenticated` + `(select auth.uid())`)
- `supabase/migrations/20261207000000_limits_and_account_deletion.sql` (make 100% idempotent)
- `supabase/migrations/20261214000000_profiles_rbac_admin.sql` (NEW, 100% idempotent: `public.app_role`, `public.account_status`, `public.profiles`, `public.biometric_consents`, `public.moderation_reports` + auto-quarantine trigger for `minor_suspected`/`non_consensual`, `public.admin_audit_logs`, `private` schema + `private.{current_user_role,is_admin,is_moderator_or_admin,is_active_account}` helpers with `GRANT USAGE ON SCHEMA private TO authenticated`, 3-layer anti-privilege-escalation via `protect_profile_privileged_columns` trigger + column `REVOKE UPDATE` + RLS, hardened Admin/Mod RPCs `admin_set_user_role` [protecting last admin], `admin_set_user_status` [mods cannot target mods/admins], `admin_moderate_content`, `admin_resolve_report`, `admin_get_dashboard_stats`, `admin_list_users`, and `preview_rating_set_invite(p_code text)` executable by `anon` & `authenticated`; also update `delete_my_account()` to cleanly cascade/handle new tables/buckets)
- `supabase/migrations/20261215000000_social_feed_and_reels.sql` (NEW, 100% idempotent: `avatars` & `social-media` buckets with Free-Tier size limits, `social_posts`, `social_comments`, `social_likes`, `social_bookmarks`, `user_follows`, counter triggers, Free-Tier quota triggers, composite keyset indexes, strict RLS blocking banned/quarantined writes/reads)
- `supabase/migrations/20261216000000_forum_guides_products.sql` (NEW, 100% idempotent: `forum_threads` with FTS `tsv` + GIN index, `forum_replies`, `forum_votes`, `mark_forum_solution` RPC, `curated_guides`, `user_guide_progress`, `curated_products`, `product_reviews` + rating trigger, Mod/Admin-only write RLS on curated catalogs, owner-isolated progress/bookmarks)
- `supabase/migrations/20261217000000_seed_guides_and_products.sql` (NEW, 100% idempotent `ON CONFLICT (slug) DO NOTHING`: 10 rich bilingual EN/PL looksmaxing Guides + 14 evidence-based Curated Products across Skincare, Hair & Grooming, Jaw/Posture, Style, Photo Gear; ZERO fake social posts or fake reviews!)
- `supabase/tests/stub.sql` (extend `auth.users` stub with `email`, `raw_user_meta_data` so profile provisioning triggers work identically to Supabase)
- `supabase/tests/run.sh` (upgrade to: Pass 1 apply all migrations on clean `t_template`; Pass 2 **re-apply all migrations a second time** proving 100% idempotency with zero `42P07/42710/42723/42701/42704` errors; Pass 3 clone fresh isolated DB per `*.test.sql` file)
- `supabase/tests/shared_sets.test.sql` (keep all existing assertions + add `preview_rating_set_invite` anon/auth tests)
- `supabase/tests/rbac_admin.test.sql` (NEW: comprehensive security tests proving anti-escalation, last-admin lock, mod-cannot-target-admin, banned-user write blocks, auto-quarantine on `minor_suspected`, append-only audit logs)
- `supabase/tests/social_platform.test.sql` (NEW: comprehensive RLS/trigger/quota tests for posts, reels, likes, comments, bookmarks, follows, forum FTS & solution RPC, guides & progress, curated products & review rating aggregation, catalog write protection)
- `docs/cloud-setup.md` (update with automated migration pipeline & production camera/auth notes)
- `docs/migrations-setup.md` (NEW: clear bilingual EN + PL step-by-step guide for configuring the 3 GitHub Secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`, running `repair_legacy=true` once, and bootstrapping the first Admin account safely)

## Forbidden Files (Owned by Concurrent/Downstream Milestones — DO NOT TOUCH)
- `packages/domain/**`, `packages/ai/**`, `services/ml/**` (M2)
- `apps/web/src/**`, `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/tests/**` (M2–M6; NOTE: Worker SHOULD run `pnpm install --frozen-lockfile` so `node_modules` and `apps/web/public/mediapipe/wasm` are populated without editing `package.json` or `pnpm-lock.yaml`)
- `apps/web/e2e/**`, `TEST_INFRA.md`, `TEST_READY.md` (E2E Track)
- `PROJECT.md` (Project Orchestrator)

## Key Reference Artifacts (Read First)
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/ORIGINAL_REQUEST.md` (MANDATORY for every subagent)
- `/home/antigravity/Forestnut/PSL-rating/PROJECT.md`
- `/home/antigravity/Forestnut/PSL-rating/.agents/teamwork/teamwork_preview_explorer_survey_3/handoff.md`

## Verification Gates
1. `pnpm install --frozen-lockfile` succeeds cleanly (`node_modules` + MediaPipe `0.10.35` WASM present, zero diff on `package.json`/`pnpm-lock.yaml`).
2. `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build` — ALL PASS.
3. `supabase/tests/run.sh` — Check if `postgresql` can be installed locally (`sudo apt-get update && sudo apt-get install -y --no-install-recommends postgresql`) or run via Docker; if Postgres is runnable in this VM, `supabase/tests/run.sh` MUST execute end-to-end and PASS (double-run idempotency + all 4 SQL test suites!). If sandbox blocks apt/docker network, document exact evidence and verify SQL syntax/semantics exhaustively.
4. Strict AND Gate: 2 Reviewers (`APPROVE`) + 2 Challengers (`APPROVE`/`PASS`) + 1 Forensic Auditor (`CLEAN`).
