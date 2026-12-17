# M1 Scope & Exclusive File Ownership

## Owned Files (M1 ONLY — Worker MUST ONLY touch these files)
- `.gitignore`
- `vercel.json`
- `apps/web/index.html`
- `.github/workflows/ci.yml`
- `.github/workflows/supabase-migrations.yml` (NEW)
- `.github/workflows/local-release.yml` (NEW)
- `supabase/config.toml` (NEW)
- `supabase/migrations/20261205000000_comparisons.sql`
- `supabase/migrations/20261206000000_shared_sets.sql`
- `supabase/migrations/20261207000000_limits_and_account_deletion.sql`
- `supabase/migrations/20261214000000_profiles_rbac_admin.sql` (NEW)
- `supabase/migrations/20261215000000_social_feed_and_reels.sql` (NEW)
- `supabase/migrations/20261216000000_forum_guides_products.sql` (NEW)
- `supabase/migrations/20261217000000_seed_guides_and_products.sql` (NEW)
- `supabase/tests/stub.sql`
- `supabase/tests/run.sh`
- `supabase/tests/shared_sets.test.sql`
- `supabase/tests/rbac_admin.test.sql` (NEW)
- `supabase/tests/social_platform.test.sql` (NEW)
- `docs/cloud-setup.md`
- `docs/migrations-setup.md` (NEW)

## Forbidden Files (Owned by Concurrent/Downstream Milestones — DO NOT TOUCH)
- `packages/domain/**`, `packages/ai/**`, `services/ml/**` (M2)
- `apps/web/src/**`, `apps/web/package.json`, `pnpm-lock.yaml`, `apps/web/tests/**` (M2–M6 / Final; note: `pnpm install --frozen-lockfile` populates `node_modules` and `apps/web/public/mediapipe/wasm` without modifying `package.json` or `pnpm-lock.yaml`!)
- `apps/web/e2e/**`, `TEST_INFRA.md`, `TEST_READY.md` (E2E Track)

## Non-Negotiable Verification Gates
1. `pnpm lint` — PASS
2. `pnpm format:check` — PASS
3. `pnpm typecheck` — PASS
4. `pnpm test` — PASS (including `index-html.test.ts`, `dependency-pin.test.ts`, etc.)
5. `pnpm build` — PASS
6. `supabase/tests/run.sh` — PASS locally if Postgres can be installed/run (with double-run idempotency gate + isolated per-test DBs + `limits_and_deletion.test.sql`, `shared_sets.test.sql`, `rbac_admin.test.sql`, `social_platform.test.sql`); if sandbox blocks Postgres installation/image download, document exact blocker and perform exhaustive SQL/PLpgSQL static & dry-run verification.
7. Strict AND Gate: 2 Reviewers (`APPROVE`) + 2 Challengers (`PASS`/`APPROVE`) + 1 Forensic Auditor (`CLEAN`).
