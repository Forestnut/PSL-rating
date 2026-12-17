# Survey Explorer 3 Handoff Report — Backend, Supabase Migrations & CI Automation, Auth/RBAC/Admin, Social Platform, Prod vs Local Modes & Environment Tooling

**Core Findings (Executive Summary):**
1. **`42P07` Root Cause & Migration Fragility:** All three existing SQL files under `supabase/migrations/` are completely non-idempotent (`create table` without `if not exists`, `create function` without `or replace`, `create trigger`/`create policy` without `drop ... if exists`, `alter table add column` without `if not exists`), and manual SQL Editor runs bypass `supabase_migrations.schema_migrations`. Additionally, `gh secret list` revealed a pre-existing unused GitHub secret (`SUPABASE_DB_URL`), and **a critical production bug exists in `vercel.json:57` (`Permissions-Policy: camera=()`)**, which silently blocks live camera scanning (`GuidedCamera.tsx:145`) on Vercel!
2. **Accounts, RBAC & Social Platform Gaps:** Authentication is fragmented across 3 isolated pages (`Account.tsx`, `Rate.tsx`, `Groups.tsx`) with zero global session store, no `public.profiles` table, no RBAC/admin controls, raw 8-char invite codes instead of shareable `/invite/:token` links with post-login redirect, and a static placeholder `Community.tsx`. Below is a complete, zero-paid-service Supabase Free Tier architecture (idempotent migrations, private-schema RLS RBAC, shareable invite links, Social Feed + embed-first Reels + Forum + Guides + Curated Products, and clean `production` vs `local` mode separation).

---

## 1. Observation

### 1.1 Supabase Directory, Migrations & Exact `42P07` Trigger
- **Files present under `supabase/`** (15 entries, NO `supabase/config.toml`):
  - `supabase/migrations/20261205000000_comparisons.sql` (63 lines)
  - `supabase/migrations/20261206000000_shared_sets.sql` (190 lines)
  - `supabase/migrations/20261207000000_limits_and_account_deletion.sql` (44 lines)
  - `supabase/tests/run.sh` (20 lines), `supabase/tests/stub.sql` (19 lines), `supabase/tests/limits_and_deletion.test.sql` (74 lines), `supabase/tests/shared_sets.test.sql` (131 lines)
  - `supabase/email-templates/{README.md,confirm-signup.html,reset-password.html,magic-link.html,change-email.html}`
- **Exact `42P07` trigger:**
  - User error (from `ORIGINAL_REQUEST.md:47`): `Error: Failed to run sql query: ERROR: 42P07: relation "rating_sets" already exists`
  - Source line: `supabase/migrations/20261206000000_shared_sets.sql:13`:
    ```sql
    create table public.rating_sets (
    ```
  - Context in `docs/cloud-setup.md:23`: manual SQL Editor execution does not populate `supabase_migrations.schema_migrations`, causing collisions with automated GitHub/CLI migrations, and `Groups.tsx:555-568` instructed the user to paste `20261206000000_shared_sets.sql` into SQL Editor when tables appeared missing or during manual setup.
- **Complete Line-by-Line Idempotency & Security Audit of Existing Migrations:**

| File | Lines | Statement / Issue | Failure on Re-run / Security Gap |
|---|---|---|---|
| `20261205000000_comparisons.sql` | L5, L18 | `create table public.photos`, `create table public.comparisons` | Fails `42P07` (`duplicate_table`) — missing `if not exists`. |
| `20261205000000_comparisons.sql` | L27–29 | `create index comparisons_{rater,winner,loser}_idx` | Fails `42P07` — missing `if not exists`. **Missing FK index on `public.photos(owner_id)`** (causes seq scans on RLS & `enforce_photo_limit()`). |
| `20261205000000_comparisons.sql` | L34–36, L39–46, L57–62 | `create policy ...` (9 policies on `photos`, `comparisons`, `storage.objects`) | Fails `42710` (`duplicate_object`) — missing `drop policy if exists`. Missing `to authenticated` target role and `(select auth.uid())` initPlan caching. |
| `20261205000000_comparisons.sql` | L50–55 | `insert into storage.buckets ... on conflict (id) do update` | **Idempotent** (only safe block in file). |
| `20261206000000_shared_sets.sql` | L13, L20, L41, L52 | `create table public.{rating_sets,rating_set_members,rating_set_invites,set_photos}` | Fails `42P07` — missing `if not exists`. **L13 is the exact line that caused the user's error.** |
| `20261206000000_shared_sets.sql` | L26, L61, L65 | `create index ...` (3 indexes) | Fails `42P07` — missing `if not exists`. **Missing FK indexes** on `rating_sets(owner_id)`, `rating_set_invites(set_id)`, `rating_set_invites(created_by)`, `set_photos(added_by)`. |
| `20261206000000_shared_sets.sql` | L29, L35, L91, L108, L144, L149 | `create function public.{is_set_member,add_set_owner_as_member,drop_member_photos,join_rating_set,photo_visible_in_my_sets,path_visible_in_my_sets}` | Fails `42723` (`duplicate_function`) — missing `or replace`. **Security gap:** `is_set_member`, `photo_visible_in_my_sets`, `path_visible_in_my_sets` are `SECURITY DEFINER` in exposed `public` schema without `revoke execute from public, anon`! Also L37 lacks `on conflict do nothing`. |
| `20261206000000_shared_sets.sql` | L38, L94 | `create trigger {rating_sets_owner_member,rating_set_members_leave}` | Fails `42710` — missing `drop trigger if exists`. |
| `20261206000000_shared_sets.sql` | L64 | `alter table public.comparisons add column set_id uuid ...` | Fails `42701` (`duplicate_column`) — missing `if not exists`. |
| `20261206000000_shared_sets.sql` | L166, L185 | `drop policy "comparisons: rater adds" ...`, `drop policy "comparisons: rater reads" ...` | Fails `42704` (`undefined_object`) on re-run — missing `if exists`. |
| `20261206000000_shared_sets.sql` | L73–86, L98–106, L130–141, L159–162, L167–189 | 15 `create policy` statements | Fails `42710` — missing `drop policy if exists`, missing `to authenticated`, missing `(select auth.uid())`. |
| `20261207000000_limits_and_account_deletion.sql` | L5, L17, L34 | `create function public.{enforce_photo_limit,enforce_comparison_limit,delete_my_account}` | Fails `42723` — missing `or replace`. |
| `20261207000000_limits_and_account_deletion.sql` | L14, L26 | `create trigger {photos_limit,comparisons_limit}` | Fails `42710` — missing `drop trigger if exists`. |
| `20261207000000_limits_and_account_deletion.sql` | L30, L42–43 | `update storage.buckets ...`, `revoke all ...`, `grant execute ...` | **Idempotent** (`delete_my_account` properly revokes from `public, anon`). |

- **Supabase Test Runner Latent Bug (`supabase/tests/`):**
  - `supabase/tests/run.sh:15-18` runs all `tests/*.test.sql` sequentially inside a **single** database `t`.
  - `supabase/tests/limits_and_deletion.test.sql:72-73` cleans up (`delete from auth.users; drop schema tests cascade;`), whereas `supabase/tests/shared_sets.test.sql` (131 lines) does **NOT** drop `schema tests` at EOF! Any newly added test file sorting lexicographically after `shared_sets.test.sql` (e.g., `social_rbac.test.sql`) will crash on `create schema tests;` with `42P06`.
  - `supabase/tests/stub.sql:3-18` stubs `auth.users(id)` only — no `raw_user_meta_data` or `email` columns yet (needed when adding `profiles` auto-provisioning triggers).

### 1.2 Auth, Accounts, RBAC & Prod vs Local Mode Observations
- **Fragmented Session Management (verified via `grep -rn 'getSession\|onAuthStateChange\|getUser' apps/web/src/`):**
  - Only 3 pages touch Supabase auth: `apps/web/src/pages/Account.tsx:138-139`, `apps/web/src/pages/Rate.tsx:89,99-100`, `apps/web/src/pages/Groups.tsx:133,136` (plus `apps/web/src/lib/sharedSets.ts:349`).
  - `AppProviders.tsx`, `TopNav.tsx`, `BottomNav.tsx`, `MoreMenu.tsx`, `Dashboard.tsx`, `Welcome.tsx`, `Community.tsx`, `Progress.tsx`, `Settings.tsx` have **zero** auth state awareness: no user menu, no avatar, no login status indicator, no role/admin visibility.
- **Concrete Account UX Bugs Observed:**
  1. `apps/web/src/pages/Account.tsx:118`: `useState<Session | null>(null)` lacks a loading state (`undefined`), causing signed-in users to see a flash of the login form before `getSession()` resolves.
  2. `apps/web/src/pages/Rate.tsx:31,244-266`: `session` starts as `undefined`, yet no loading guard exists — the voting/upload screen briefly renders empty before redirecting or loading.
  3. `apps/web/src/pages/Account.tsx:323-375`: Signed-in state offers **no** profile editing (username, display name, avatar, bio, goals), **no** password change (only during `PASSWORD_RECOVERY` at L295), **no** email change (despite `supabase/email-templates/change-email.html` existing), **no** magic link sign-in (despite `supabase/email-templates/magic-link.html` existing), and **no** 18+ / Terms / GDPR Art. 9 consent checkbox or DB ledger (despite `Terms.tsx:35` asserting 18+ confirmation on account creation).
  4. `apps/web/src/pages/Account.tsx:178,197,199,220,236`: All redirect URLs are hardcoded to `${window.location.origin}/account`; there is **no** post-login redirect (`?next=...`) back to `/groups`, `/rate`, or `/invite/:token`.
  5. `apps/web/src/pages/Account.tsx:338`: `onClick={() => void client?.auth.signOut()}` has no `busy` lock, error feedback, or local state cleanup.
  6. `apps/web/src/pages/Account.tsx:251-259`: Account deletion only deletes flat files in the `photos` bucket (`list(folder)`), and would fail to delete `auth.users` once users have files in additional buckets (`avatars`, `social-media`) or nested paths.
  7. `apps/web/src/pages/Account.tsx` and `apps/web/src/pages/Rate.tsx`: Both are **100% hardcoded English** (ignore `useLocale()`).
  8. **Zero RBAC & Zero Admin Panel:** No `profiles` table, no `role` column, no `moderation_reports`, no `admin_audit_logs`, no `/admin` route in `apps/web/src/router.tsx`. (`docs/commercial-architecture.md:32-166` only sketched future concepts assuming a deployed NestJS backend, which is explicitly NOT deployed per `docs/deploy.md:10`.)
- **No Production vs Local Mode Separation:**
  - `apps/web/src/router.tsx:37-45`: Root path `/` renders `Dashboard` (local IndexedDB workbench / `Onboarding`), while `/welcome` (the marketing landing page) is hidden inside `MoreMenu.tsx:89`.
  - `apps/web/src/lib/cloud.ts:5-31` & `apps/web/vite.config.ts:16-21`: Only 3 env vars (`FACELAB_SUPABASE_URL`, `FACELAB_SUPABASE_ANON_KEY`, `FACELAB_AUTH_GOOGLE`) are compiled into `__FACELAB_CLOUD__`. There is no `VITE_APP_MODE` / `FACELAB_APP_MODE` flag distinguishing public Vercel production (`auth-first` landing → logged-in platform) from local dev/testing builds (offline-first + local NestJS AI + sandbox).

### 1.3 Social Platform & Invite Links Observations
- **Clunky Invite-Code-Only Flow (`apps/web/src/pages/Groups.tsx` & `apps/web/src/lib/sharedSets.ts`):**
  - `Groups.tsx:346-358`: `handleCopyInvite(code)` copies only the raw 8-character string (e.g., `A7K9M2P4`), NOT a clickable URL.
  - `Groups.tsx:660-687`: Joining requires manually opening `/groups`, signing in (getting dropped at `/account` with no return redirect), navigating back to `/groups`, and pasting the raw code.
  - `router.tsx`: No `/invite/:token`, `/group/:id`, `/post/:id`, or `/forum/:id` routes exist.
  - `Groups.tsx:758-761, 880-895`: Group members have no display names/avatars (only raw `user_id` UUIDs in `rating_set_members`), and owners have no UI to remove a member even though `20261206000000_shared_sets.sql:82-86` allows owner removal in RLS.
  - `Groups.tsx:983-1055`: Members cannot upload a photo inside `/groups` — they must go to `/rate`, upload, return to `/groups`, and select from a text-only `<select>` (`Male #1 · 12/13/2026`) without image thumbnails.
  - `sharedSets.ts:360-396`: Downloads every thumbnail via separate `storage.download()` blob requests instead of batched `createSignedUrls()` (unlike `Rate.tsx:65`).
- **Static Placeholder Community Page (`apps/web/src/pages/Community.tsx`, 1,325 lines):**
  - Hardcoded `COMMUNITY_GUIDES` (10 items, L140–504), `CREATOR_PROTOCOLS` (4 items, L528–653), `ROADMAP_LIVE` (L655–711), `ROADMAP_PLANNED` (L713–750).
  - Bookmarks live only in `localStorage` (`facelab.community.bookmarks.v1`, L34).
  - Zero real posts, zero before/after feed, zero videos/reels, zero forum threads/replies, zero curated products/reviews.
  - Navigation sprawl (`apps/web/src/components/layout/navigation.ts:12-109`): 4 `WORKSPACE_NAV` + 9 `CONFIG_NAV` + 9 per-analysis routes = **22+ routes** competing for attention, with `/community`, `/groups`, `/guides`, `/progress`, `/rate`, `/account` all buried in the `More` overflow menu!

### 1.4 CI/CD, Vercel, GitHub & VM Environment Tooling Observations
- **CRITICAL Vercel Bug (`vercel.json:55-58`):**
  ```json
  {
    "key": "Permissions-Policy",
    "value": "camera=(), microphone=(), geolocation=(), payment=()"
  }
  ```
  - `camera=()` **explicitly forbids `getUserMedia` camera access on the origin**, directly breaking `apps/web/src/components/analysis/GuidedCamera.tsx:145` (and any upcoming 3D camera/video face scan) on `https://facelab-alpha.vercel.app`! Must be changed to `camera=(self), microphone=(), geolocation=(), payment=()`.
- **`apps/web/index.html:7`:** `<meta name="robots" content="noindex, nofollow" />` — blocks search engines; should be removed (or toggled off) for public production launch.
- **`.github/workflows/ci.yml` (49 lines):**
  - Job `check` (Node 22, pnpm): `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`.
  - Job `database`: `sudo apt-get install -y --no-install-recommends postgresql` (missing `sudo apt-get update` before install) + `supabase/tests/run.sh`.
  - **No migration deployment workflow** and **no GitHub Release workflow** exist.
- **GitHub Metadata (verified via `gh` CLI):**
  - Repo: `Forestnut/PSL-rating` (PUBLIC, default branch `main`), `gh` authenticated as `Forestnut`.
  - **Existing Secret:** `SUPABASE_DB_URL` (`2026-11-30T23:22:36Z`) — unused by any workflow in `.github/workflows/` or git history!
  - GitHub Variables: none. GitHub Releases: none. Latest CI run (`#49109723517`): passed in `1m9s`.
- **Test Invariants Implementers MUST Preserve or Deliberately Update:**
  - `apps/web/tests/dependency-pin.test.ts`: `@mediapipe/tasks-vision` pinned to exact `0.10.35` (zero Google telemetry).
  - `apps/web/tests/index-html.test.ts`: WCAG pinch-zoom viewport, icons/manifest/OG tags.
  - `apps/web/tests/plain-language.test.tsx`: `Settings` & `Library` default views forbid `env`, `FACELAB_`, `base url`, `token`, `landmark id`, `expression language`, `formula`.
  - `apps/web/tests/cloud-config.test.ts` & `auth-errors.test.ts`: `pickCloudEnv` rejects secret keys and returns only exact whitelisted keys.
  - `apps/web/tests/landing-legal.test.tsx` & `community-hub.test.tsx`: assert exact `WORKSPACE_NAV` (4 items) and `CONFIG_NAV`/`NAV_ICONS` keys — must be updated cleanly in sync with any nav redesign.
  - `apps/web/src/lib/i18n.ts:11`: `DEFAULT_LOCALE = "en"` (SSR hydration invariant).
- **VM Tooling Inventory (verified 2026-12-13T14:50–14:52Z):**

| Tool | Status in VM | Version / Details |
|---|---|---|
| `node` / `npm` / `pnpm` | Installed | Node `v22.23.5`, pnpm `10.28.0` (`/opt/nvm/current/bin/`) |
| `git` | Installed | Clean `main` (`?? .agents/` only) |
| `gh` | Installed & Authed | `gh 2.103.3`, logged in as `Forestnut` (`GH_TOKEN`) |
| `google-chrome` | Installed | `Google Chrome 158.0.8127.36` (`/usr/bin/google-chrome`) |
| `playwright` | Installed (shim) | `/opt/pyenv/shims/playwright` (no browsers in `~/.cache/ms-playwright`) |
| `docker` | Installed & Running | Docker Server `29.10.0` (0 local images pulled) |
| `sudo` | Passwordless | `uid=1001(antigravity)`, groups `sudo, docker`, `SUDO_NOPASSWD=yes` |
| `psql` / `postgres` / `initdb` / `pg_isready` | **NOT installed** | `/usr/lib/postgresql/*/bin` absent → `supabase/tests/run.sh` cannot run locally without installing `postgresql` or running a Postgres Docker container |
| `supabase` CLI | **NOT installed** | Not present on PATH or via dpkg |
| Outbound HTTP (`supabase.com`) | Restricted/blocked | `read_url_content` returned DNS `no such host` (while `gh` reaches GitHub API) |

---

## 2. Logic Chain

### 2.1 Why `42P07` Happened & How to Permanently Eliminate Manual SQL Pasting
1. **Observation link:** `20261206000000_shared_sets.sql:13` runs bare `create table public.rating_sets` (non-idempotent), AND `docs/cloud-setup.md:23` explains manual SQL Editor execution skips `supabase_migrations.schema_migrations`. Meanwhile Supabase MCP lacks access to org `mvykxkozrvbpammlubxj` (`ORIGINAL_REQUEST.md:70`).
2. **Inference:** Even if we add a new migration today, any attempt to run `supabase db push` against `mvykxkozrvbpammlubxj` would immediately replay `20261205000000`–`20261207000000` if they are missing from `schema_migrations`, crashing again on `42P07`. Furthermore, GitHub Actions `ubuntu-latest` runners are **IPv4-only**, whereas Supabase Free Tier direct DB hosts (`db.<ref>.supabase.co:5432`) are IPv6-only; `supabase link --project-ref` + `supabase db push` via `SUPABASE_ACCESS_TOKEN` automatically resolves the IPv4 Session Pooler endpoint!
3. **Solution:**
   - **Step A (Idempotency Hardening):** Rewrite the 3 legacy migrations (`20261205000000`, `20261206000000`, `20261207000000`) to be 100% idempotent (`create table if not exists`, `create index if not exists`, `alter table ... add column if not exists`, `create or replace function`, `drop trigger if exists` + `create trigger`, `drop policy if exists` + `create policy`), add missing FK indexes + `to authenticated` + `(select auth.uid())`, revoke `PUBLIC`/`anon` execute on `SECURITY DEFINER` helpers, AND add a minimal `supabase/config.toml`.
   - **Step B (Double-Run CI Proof):** Upgrade `supabase/tests/run.sh` to (1) execute every migration **twice** back-to-back to prove idempotency, and (2) run each `tests/*.test.sql` in an isolated DB cloned from the migrated template DB (fixing the missing `drop schema tests` bug in `shared_sets.test.sql`).
   - **Step C (Automated GitHub Actions Pipeline — `.github/workflows/supabase-migrations.yml`):**
     - Triggers: `push` on `main` (`paths: ['supabase/migrations/**']`) + `workflow_dispatch` with inputs `dry_run: boolean` (default `false`) and `repair_legacy: boolean` (default `false`).
     - Concurrency: `group: supabase-migrations-prod`, `cancel-in-progress: false`.
     - Job 1 (`verify`): Runs `supabase/tests/run.sh` (including double-run idempotency + all RLS tests) on local CI Postgres before touching prod.
     - Job 2 (`deploy`, needs `verify`):
       - Checks if `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD` are configured. If missing on an automated `push`, outputs a clear setup checklist in `$GITHUB_STEP_SUMMARY` and exits cleanly (or warns) instead of breaking unrelated merges; on manual `workflow_dispatch`, fails loudly naming the missing secrets.
       - Uses `supabase/setup-cli@v1`.
       - Runs `supabase link --project-ref "$SUPABASE_PROJECT_ID" --password "$SUPABASE_DB_PASSWORD"`.
       - If `repair_legacy == true`, runs `supabase migration repair --status applied 20261205000000 20261206000000 20261207000000` (one-time reconciliation of manually-pasted legacy migrations!).
       - Runs `supabase db push --dry-run` (when `dry_run == true`) or `supabase db push --include-all` (when applying).
       - Prints `supabase migration list --linked` to `$GITHUB_STEP_SUMMARY`.
     - **User's 1-time setup (exact 3 GitHub Secrets in `Settings → Secrets and variables → Actions`):**
       1. `SUPABASE_ACCESS_TOKEN` — Scoped Personal Access Token (`sbp_...`) limited to the FaceLab org/project (`mvykxkozrvbpammlubxj`) from Supabase Dashboard → Account → Access Tokens.
       2. `SUPABASE_PROJECT_ID` — `mvykxkozrvbpammlubxj`
       3. `SUPABASE_DB_PASSWORD` — FaceLab Postgres database password.
       *(Also audit/remove legacy unused `SUPABASE_DB_URL` from `2026-11-30` to avoid confusion.)*

### 2.2 Fixing Weak Accounts + Supabase-Native RBAC & Admin Panel (Zero Paid Backend)
1. **Observation link:** `apps/api` is NOT deployed (`docs/deploy.md:10`); all auth/DB interactions happen directly from the browser via `@supabase/supabase-js` (`apps/web/src/lib/supabase.ts`). Currently only 3 isolated pages subscribe to `onAuthStateChange`, there is no `profiles` table, and `Account.tsx` lacks profile editing, redirects, magic links, and consent logging.
2. **Inference:** Because there is no deployed Node API server, **PostgreSQL RLS + hardened `SECURITY DEFINER` RPCs in Supabase MUST be the sole authoritative security boundary** for RBAC, moderation, and anti-privilege-escalation. Never rely on React route hiding or `user_metadata` JWT claims (which users can mutate via `supabase.auth.updateUser()`).
3. **Architecture:**
   - **Global `useAuthStore` (`apps/web/src/store/auth.ts`)** initialized once in `AppProviders.tsx`:
     - Holds `{ initialized, status: 'loading' | 'signed-out' | 'signed-in' | 'suspended' | 'banned' | 'local-guest', session, user, profile, role, error }`.
     - Single `onAuthStateChange` subscription for the entire SPA; automatically fetches/refreshes `public.profiles` on sign-in and clears cloud state on sign-out.
     - Tracks `postLoginRedirect` (`?next=` + `sessionStorage`) so OAuth, email confirmation, magic link, and password login always return the user to `/invite/:token`, `/groups/:id`, `/post/:id`, etc.
     - Exposes TopNav account pill (avatar + `@username` + role badge for Mod/Admin + quick dropdown: Profile, Saved, Admin Panel [if Mod/Admin], Settings, Sign out).
   - **Unified Auth & Account Experience (`/auth` + `/account` + `/u/:username`):**
     - **Sign-in methods:** Email + Password, Magic Link (OTP email), Google OAuth (all preserving `?next=` redirect and handling PKCE/hash errors cleanly with bilingual EN/PL copy!).
     - **Sign-up onboarding:** Email, password (strength meter + repeat), `@username` (live availability check), display name, **required 18+ & Terms / GDPR Art. 9 checkbox** (writes row to `biometric_consents`), and guided onboarding step (select focus pillars: Skincare / Hair / Jawline / Posture / Style).
     - **Account Management (`/account`):** Edit display name, `@username`, avatar upload (cropped 256×256 WebP in `avatars` bucket), bio, focus goals, locale sync; Change password & Change email (using existing `supabase/email-templates/`); GDPR consent log viewer; complete Account Deletion (recursively clears `photos`, `avatars`, and `social-media` user folders before calling `delete_my_account()`).
   - **Database RBAC Design (`supabase/migrations/20261214000000_profiles_rbac_admin.sql`):**
     - Types (idempotent `DO $$ ... END $$;`):
       - `public.app_role`: `'user' | 'moderator' | 'admin'`
       - `public.account_status`: `'active' | 'suspended' | 'banned'`
     - Tables:
       - `public.profiles`: `id` PK FK `auth.users`, `username` (citext/lower unique index, 3–24 `[a-z0-9_]`), `display_name`, `avatar_url`, `bio`, `role` (`default 'user'`), `status` (`default 'active'`), `status_reason`, `suspended_until`, `locale`, `goals text[]`, `age_confirmed_18_plus`, `onboarding_completed`, `is_public`, `created_at`, `updated_at`.
       - `public.biometric_consents`: append-only GDPR Art. 9 ledger (`user_id`, `consent_type`, `policy_version`, `granted`, `surface`, `created_at`).
       - `public.moderation_reports`: `id`, `reporter_id`, `target_type`, `target_id`, `reason`, `details`, `status`, `handled_by`, `resolution_note`, `created_at`, `resolved_at`. Trigger auto-quarantines target row on `'minor_suspected'` or `'non_consensual'`!
       - `public.admin_audit_logs`: append-only (`id`, `actor_id`, `actor_role`, `action`, `target_type`, `target_id`, `reason`, `metadata jsonb`, `created_at`).
     - **Anti-Recursion & Anti-Escalation Security Core:**
       - Create non-exposed `private` schema (`create schema if not exists private;`).
       - Helper functions in `private` (`security definer`, `stable`, `set search_path = ''`, granted ONLY to `authenticated`, revoked from `public, anon`):
         - `private.current_user_role() returns public.app_role`
         - `private.is_admin() returns boolean`
         - `private.is_moderator_or_admin() returns boolean`
         - `private.is_active_account() returns boolean` (returns true only if `status = 'active'` OR (`status = 'suspended' and suspended_until < now()`))
       - **Privilege Escalation Prevention (3 layers):**
         1. `BEFORE UPDATE` trigger `protect_profile_privileged_columns` on `public.profiles`: rejects ANY modification of `role`, `status`, `status_reason`, or `suspended_until` unless `current_setting('facelab.allow_privileged_profile_update', true) = 'true'` (or DB superuser in SQL Editor).
         2. `REVOKE UPDATE (role, status, status_reason, suspended_until) ON public.profiles FROM authenticated, anon;`
         3. Strict `UPDATE` policy: `to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id)`.
       - **Hardened Admin/Mod RPCs** (all in `public`, `SECURITY DEFINER`, `set search_path = ''`, `revoke all from public, anon`, `grant execute to authenticated`, explicit `private.is_admin()` / `private.is_moderator_or_admin()` checks, transaction-local GUC `set_config(..., 'true', true)`, automatic `admin_audit_logs` insert):
         - `public.admin_set_user_role(p_target_user uuid, p_role public.app_role, p_reason text default null)` (admin only; refuses removing the last remaining admin!)
         - `public.admin_set_user_status(p_target_user uuid, p_status public.account_status, p_reason text, p_suspended_until timestamptz default null)` (mod/admin; mods cannot target admins or other mods!)
         - `public.admin_moderate_content(p_target_type text, p_target_id uuid, p_action text, p_reason text default null)` (`quarantine | restore | pin | unpin | lock | unlock | feature | unfeature | delete`)
         - `public.admin_resolve_report(p_report_id uuid, p_status text, p_resolution_note text default null)`
         - `public.admin_get_dashboard_stats()` (JSONB aggregates)
         - `public.admin_list_users(p_search text, p_role public.app_role, p_status public.account_status, p_limit int, p_offset int)`
       - **First Admin Bootstrap (Secure):** Owner runs 1 SQL command once in Supabase SQL Editor (or via a `workflow_dispatch` GitHub Action input):
         ```sql
         update public.profiles set role = 'admin'
         where id = (select id from auth.users where lower(email) = lower('YOUR_EMAIL'));
         ```
         Never expose an unauthenticated/self-claim bootstrap endpoint.

### 2.3 Clean Production vs Local/Dev Mode Separation
1. **Observation link:** User explicitly asked for a real production web platform (landing page → login → app/social panel, like FaceIQ Labs) while keeping a separate local testing edition (e.g., via GitHub Releases / local dev) without breaking existing local-first tests.
2. **Design (`apps/web/src/lib/appMode.ts`):**
   - Env variable: `VITE_APP_MODE` = `"production"` | `"local"`.
   - Automatic safe resolution:
     - Explicit `VITE_APP_MODE=production` → Production Mode.
     - Explicit `VITE_APP_MODE=local` → Local Mode.
     - Default when unset: `"production"` if `import.meta.env.PROD && cloudConfig.ok`; otherwise `"local"` (so `pnpm dev`, Vitest unit tests without `.env.local`, and offline builds work seamlessly!).
   - Note: Reading `import.meta.env.VITE_APP_MODE` avoids breaking existing `pickCloudEnv` unit tests (`cloud-config.test.ts:50`, `auth-errors.test.ts:40`).
   - **Behavior Matrix:**

| Capability | Production Mode (`VITE_APP_MODE=production` on Vercel) | Local / Testing Mode (`VITE_APP_MODE=local` / GitHub Release) |
|---|---|---|
| `/` when signed out | **Flagship Landing Page** (cinematic hero, interactive 3D/ratio preview, community showcase, clear "Get started / Sign in" CTAs) | Direct access to Workspace Dashboard + link to `/welcome` |
| `/` when signed in | **App Home / Hub** (latest scan, community feed, glow-up streak, quick actions) | Same, backed by Local Sandbox + optional Supabase |
| App/Social Routes (`/scan`, `/community`, `/groups`, `/admin`, etc.) | Auth-first (`RequireAuth` redirects to `/auth?next=<path>`); public read-only previews on `/guides`, `/share`, `/invite/:token`, `/privacy`, `/terms` | Open access via Local Guest Sandbox (no login blocker) |
| Social Feed / Forum / Guides / Products / Admin | Live Supabase Postgres + Storage (RLS-enforced) | Live Supabase if configured, OR automatic rich Local IndexedDB/localStorage Sandbox fallback |
| Dev Role Switcher (`user`/`mod`/`admin`) | **Strictly disabled** (dead-code eliminated) | Available in Settings/TopNav banner to test RBAC & Admin Panel locally |
| Local NestJS AI API (`apps/api`) & Eval Harnesses | Hidden/optional BYOK only | Enabled (`FACELAB_API_URL`, Ollama, `eval:london`) |
| Distribution | Automatic Vercel deploy on `main` | GitHub Release `.zip` via `.github/workflows/local-release.yml` (tagged `v*` or manual dispatch) |

### 2.4 Shareable Invite Links & Full Looksmaxing Social Platform (100% Supabase Free Tier)
1. **Shareable Invite Links (`/invite/:token`, `/group/:id`, `/post/:id`, `/forum/:id`):**
   - Add RPC `public.preview_rating_set_invite(p_code text)` (`SECURITY DEFINER`, executable by `anon` & `authenticated`): returns ONLY `{ valid, set_id, set_name, owner_username, owner_display_name, owner_avatar_url, member_count, expires_at, uses_remaining, already_member }` — zero leakage of photos or members.
   - Add `public.buildInviteUrl(code, origin)` → `${origin}/invite/${code}` (with backwards-compatible parsing of both full URLs and raw codes in `normalizeInviteCode()`).
   - Invite share UX in `Groups.tsx`: 1-click **Copy Link**, **Web Share API (`navigator.share`)**, **Inline SVG QR Code**, and owner member-list with `@username`, avatar, and "Remove member" button, PLUS direct photo upload inside `/groups` with visual thumbnail picker, AND switching `signThumbUrls()` from `storage.download()` blobs to batched `createSignedUrls()` (matching `Rate.tsx`).
   - Deep-link login loop: clicking `/invite/A7K9M2P4` while signed out displays the rich preview card + "Sign in to join" → `/auth?next=/invite/A7K9M2P4` → returns to `/invite/A7K9M2P4` → joins via `join_rating_set(code)` → opens `/groups/:setId`.
2. **Looksmaxing Social Platform Schema (2 new idempotent migrations + 1 idempotent seed migration):**
   - **`20261215000000_social_feed_and_reels.sql`** (Feed, Reels, Likes, Comments, Bookmarks, Follows, Storage Buckets):
     - Buckets: `avatars` (public, 300 KB limit, `image/jpeg, image/png, image/webp`), `social-media` (public read, owner-folder write/update/delete, 8 MB limit, `image/jpeg, image/png, image/webp, video/mp4, video/webm`).
     - `public.social_posts`: `id`, `author_id` FK `profiles`, `kind` (`'post' | 'before_after' | 'scan_share' | 'reel'`), `title`, `body` (1..2000), `pillar`, `tags text[]` (<=6), `media_urls text[]` (<=4), `video_provider` (`'youtube' | 'tiktok' | 'vimeo' | 'direct' | 'storage'`), `video_url`, `video_thumbnail_url`, `video_duration_sec`, `video_aspect` (`'9:16' | '16:9' | '1:1'`), `scan_summary jsonb` (zero-photo `ShareCardPayload`), `consent_confirmed`, `is_pinned`, `is_quarantined`, `is_deleted`, `likes_count`, `comments_count`, `bookmarks_count`, `created_at`, `updated_at`.
       - **Zero-Cost Reels Strategy:** Primary Reels mode uses sanitized embeds (YouTube Shorts / TikTok / Vimeo / direct MP4) consuming **0 bytes** of Supabase Storage; optional short native uploads capped at <= 8 MB / <= 15s and max 3 video posts per user via DB trigger (`enforce_social_quotas()`).
       - Composite keyset index: `(created_at desc, id desc) where not is_quarantined and not is_deleted` + `(kind, created_at desc, id desc)` + `(author_id, created_at desc)`.
     - `public.social_comments`: `id`, `post_id` FK, `author_id` FK, `parent_id` FK (optional 1-level reply), `body` (1..1000), `likes_count`, `is_quarantined`, `is_deleted`, `created_at`. Trigger maintains `social_posts.comments_count`.
     - `public.social_likes`: `(user_id, post_id)` PK + counter trigger.
     - `public.social_bookmarks`: `(user_id, target_type, target_id)` PK (`'post' | 'guide' | 'product' | 'thread'`).
     - `public.user_follows`: `(follower_id, following_id)` PK + `check (follower_id <> following_id)`.
     - Quota triggers: max 20 posts/24h, max 100 comments/24h, max 30 media posts & 3 uploaded video clips per regular user (admins/mods exempt) — keeps Free Tier 500 MB DB & 1 GB Storage safe.
   - **`20261216000000_forum_guides_products.sql`** (Forum, Curated Guides & Progress, Curated Products & Reviews):
     - `public.forum_threads`: `id`, `author_id`, `category` (`'skincare' | 'hair_grooming' | 'jaw_posture' | 'style' | 'science_calibration' | 'beginner_qa' | 'rate_advice'`), `title` (4..140), `body` (10..6000), `tags text[]`, `is_pinned`, `is_locked`, `is_solved`, `solved_reply_id`, `is_quarantined`, `upvotes_count`, `replies_count`, `last_activity_at`, `created_at`, `tsv tsvector generated always as (...) stored` + GIN index + keyset index `(category, is_pinned desc, last_activity_at desc, id desc)`.
     - `public.forum_replies`: `id`, `thread_id` FK, `author_id` FK, `parent_id` FK, `body` (1..4000), `is_solution`, `upvotes_count`, `is_quarantined`, `created_at`. Trigger maintains `replies_count` & `last_activity_at`. Thread author or Mod/Admin can mark a reply as `is_solution` via RPC `mark_forum_solution(p_thread_id, p_reply_id)`.
     - `public.forum_votes`: `(user_id, target_type, target_id)` PK, `value smallint check (value in (1, -1))` + trigger updating `upvotes_count`.
     - `public.curated_guides`: `id`, `slug unique`, `pillar`, `difficulty` (`'beginner' | 'intermediate' | 'advanced'`), `title_en`, `title_pl`, `summary_en`, `summary_pl`, `content_en jsonb`, `content_pl jsonb`, `read_time_min`, `cover_image_url`, `is_featured`, `is_published`, `sort_order`, `author_id`, `created_at`, `updated_at`. RLS: public read when `is_published = true`, write ONLY by `private.is_moderator_or_admin()`.
     - `public.user_guide_progress`: `(user_id, guide_id)` PK, `completed_steps text[]`, `completed_at`, `updated_at`. Owner-only RLS.
     - `public.curated_products`: `id`, `slug unique`, `pillar`, `budget_tier` (`'budget' | 'mid' | 'premium'`), `name`, `brand`, `category_label_en`, `category_label_pl`, `summary_en`, `summary_pl`, `why_it_works_en`, `why_it_works_pl`, `key_ingredients text[]`, `evidence_level`, `approx_price_range`, `info_url` (https-only check), `image_url`, `is_featured`, `is_published`, `avg_rating numeric(3,2)`, `reviews_count`, `created_at`, `updated_at`. Public read, Mod/Admin write. Zero checkout/affiliate payment flows.
     - `public.product_reviews`: `id`, `product_id` FK, `author_id` FK, `rating smallint (1..5)`, `pros`, `cons`, `body` (5..1000), `is_quarantined`, `created_at`, `unique (product_id, author_id)` + trigger recalculating `avg_rating` & `reviews_count`.
   - **`20261217000000_seed_guides_and_products.sql`** (Idempotent Catalog Seed):
     - `INSERT ... ON CONFLICT (slug) DO NOTHING` populating 10 rich bilingual Guides (Beginner → Intermediate → Advanced) and 14 evidence-based Curated Products across Skincare, Hair & Grooming, Jaw/Oral/Posture, Style, and Photo Gear — guaranteeing a rich, non-empty experience on day 1 with **zero fake social posts or fake reviews**.
   - **Client Service Layer (`apps/web/src/lib/social/`):**
     - `authService.ts` + `store/auth.ts` (session, profile CRUD, avatar upload, GDPR consent insert, full account wipe)
     - `adminService.ts` (RPC wrappers for roles, user moderation, content actions, reports, stats, audit logs)
     - `feedService.ts` (cursor-paginated posts/reels, video embed URL sanitizer, likes/comments/bookmarks/follows, Local Sandbox fallback)
     - `forumService.ts` (categories, full-text search, threads, replies, upvotes, mark solution, Local Sandbox fallback)
     - `catalogService.ts` (curated guides + checklist progress sync, curated products + community reviews, Local Sandbox fallback)
     - `inviteService.ts` (`preview_rating_set_invite`, URL builder/parser, Web Share + QR helpers)

---

## 3. Caveats

1. **Live Remote Supabase State Not Directly Queried:** Per `ORIGINAL_REQUEST.md:70`, Supabase MCP does not expose org `mvykxkozrvbpammlubxj`, and outbound DNS from this VM to `supabase.com` is blocked (`no such host`). We cannot directly query `supabase_migrations.schema_migrations` on `mvykxkozrvbpammlubxj` from here. That is why the migration pipeline MUST include both **100% idempotent DDL** AND the `repair_legacy` workflow input.
2. **Unknown Target of Existing `SUPABASE_DB_URL` Secret:** `gh secret list` showed `SUPABASE_DB_URL` created `2026-11-30T23:22:36Z`, which predates the first Supabase migration commit (`2026-12-05`). Because GitHub secrets are write-only, we cannot inspect its value; it may point to an older DB or direct IPv6 host. Relying on the standard 3 secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`) via `supabase link` is strictly more reliable.
3. **Local Postgres Testing in This VM:** Neither `postgresql` nor `supabase` CLI is preinstalled in this VM, and outbound DNS/apt/docker-hub reachability wasn't tested with network writes (read-only survey). Implementers should verify whether `sudo apt-get update && sudo apt-get install -y postgresql` works in this VM; if offline/blocked, GitHub Actions `.github/workflows/ci.yml` (`database` job) remains the verified Postgres execution runner.
4. **Supabase Free Tier Constraints & Trade-offs:**
   - 500 MB Postgres, 1 GB Storage, 5 GB egress/month, pauses after 7 days of inactivity, built-in SMTP capped at ~2–4 emails/hour (`docs/cloud-setup.md:90`). For smooth onboarding on Free Tier, recommend documenting Google OAuth setup + optionally disabling "Confirm email" during early beta OR adding free Resend SMTP (3,000 emails/mo free) later.
   - `private` schema functions called from RLS policies require `GRANT USAGE ON SCHEMA private TO authenticated` and `GRANT EXECUTE ON FUNCTION private.<fn>() TO authenticated` (while keeping `private` excluded from PostgREST exposed schemas). Verify this exact grant behavior in `supabase/tests/stub.sql` and Postgres RLS tests!
5. **Existing Unit Tests Coupled to Navigation:** `apps/web/tests/landing-legal.test.tsx:141-158` and `apps/web/tests/community-hub.test.tsx:135-159` hard-assert `WORKSPACE_NAV` length === 4 and specific labels (`["Dashboard", "History", "Compare", "FaceGPT"]`). Any navigation streamlining MUST update these tests intentionally in the same PR.

---

## 4. Conclusion

The backend, database, auth, and social architecture can be upgraded cleanly into a production-ready Looksmaxing Social Platform at **$0/month** on Vercel + Supabase Free Tier by executing 5 tightly scoped workstreams:

1. **Immediate Infra & Migration Fix (Highest Priority):**
   - Fix `vercel.json:57` (`camera=()` → `camera=(self)`) so live camera & 3D video face scan work in production.
   - Make all 3 legacy migrations (`20261205000000`–`20261207000000`) 100% idempotent, add missing FK indexes & `(select auth.uid())` RLS optimizations, add `supabase/config.toml`, fix `supabase/tests/run.sh` (per-test isolated DB + double-run idempotency test), and add `sudo apt-get update` in `.github/workflows/ci.yml`.
   - Add `.github/workflows/supabase-migrations.yml` (`supabase/setup-cli` + `link` + optional `repair_legacy` + `db push` / `--dry-run`) and document the 3 one-time GitHub Secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`) clearly in Polish.
2. **Global Auth, Profiles, GDPR Consent & RBAC Foundation:**
   - Ship `20261214000000_profiles_rbac_admin.sql` (`profiles`, `biometric_consents`, `moderation_reports`, `admin_audit_logs`, `private.*` RLS helpers, anti-escalation trigger + column-level revoke, hardened Admin/Mod RPCs, `preview_rating_set_invite`).
   - Ship `useAuthStore`, unified bilingual `/auth` + `/account` (Email/Password + Magic Link + Google OAuth + `?next=` redirect + profile/avatar editor + 18+ consent + multi-bucket account deletion) and TopNav account menu.
   - Ship `/admin` RBAC-protected Admin & Moderation Dashboard (KPIs, report queue, user/role management, content moderation, guide/product curation, audit log).
3. **Production vs Local Mode & GitHub Local Releases:**
   - Ship `appMode.ts` (`VITE_APP_MODE=production|local`): Vercel Production opens with the flagship Landing Page at `/` and auth-gated platform; Local Mode keeps frictionless local-first workbench + local AI + sandbox + Dev Role Switcher.
   - Add `.github/workflows/local-release.yml` for one-click/tagged Local Testing Edition releases on GitHub.
4. **Shareable Invite Links & Upgraded Friend Groups:**
   - Add `/invite/:token` and `/groups/:id` routes with safe public invite preview cards, post-login redirect completion, 1-click Copy Link + Web Share API + SVG QR Code, visible member profiles (`@username` + avatars), owner kick controls, direct photo upload inside `/groups`, and batched `createSignedUrls()`.
5. **Looksmaxing Social Platform (Feed, Reels, Forum, Guides, Curated Products):**
   - Ship `20261215000000_social_feed_and_reels.sql`, `20261216000000_forum_guides_products.sql`, and `20261217000000_seed_guides_and_products.sql` plus matching RLS test suites (`rbac_admin.test.sql`, `social_platform.test.sql`) and clean Supabase + Local Sandbox client services (`apps/web/src/lib/social/`).

---

## 5. Verification Method

### 5.1 Database Migrations, Idempotency & RLS Security Verification
1. **Local / CI Postgres Test Suite (must run on every PR & before prod deploy):**
   ```bash
   supabase/tests/run.sh
   ```
   Verify `run.sh` executes:
   - Pass 1: apply every `supabase/migrations/*.sql` on clean DB `t_template`.
   - Pass 2 (**Idempotency Gate**): re-apply every `supabase/migrations/*.sql` a **second time** on `t_template` — MUST succeed with exit code `0` (zero `42P07`, `42710`, `42723`, `42701`, `42704` errors!).
   - Pass 3: run each `supabase/tests/*.test.sql` against its own fresh database cloned from `t_template`:
     - `limits_and_deletion.test.sql` (existing)
     - `shared_sets.test.sql` (existing + `preview_rating_set_invite` anon/auth checks)
     - `rbac_admin.test.sql` (proves: regular user CANNOT update own `role` or `status` via direct `UPDATE`; non-admin CANNOT call `admin_set_user_role`; mod CANNOT suspend/ban admin; admin CANNOT demote last admin; banned user CANNOT insert posts/comments/threads/groups; `minor_suspected` report auto-quarantines target; audit logs are append-only & invisible to regular users)
     - `social_platform.test.sql` (proves: quarantined/deleted posts hidden from public; likes/comments/replies/ratings triggers stay accurate; rate/quota triggers enforce free-tier limits; non-mod CANNOT mutate `curated_guides`/`curated_products`; `user_guide_progress` & `social_bookmarks` stay owner-isolated)
2. **Remote Migration Dry-Run & Live Verification (GitHub Actions):**
   - Trigger `.github/workflows/supabase-migrations.yml` via `workflow_dispatch` with `dry_run=true` and `repair_legacy=true` first; confirm clean diff in `$GITHUB_STEP_SUMMARY`.
   - Run with `dry_run=false`, then verify `supabase migration list --linked` shows all local & remote timestamps matched.

### 5.2 Application, Auth, Invite Links & Vercel Verification
1. **Repo Quality Gates (zero regressions):**
   ```bash
   pnpm lint && pnpm format:check && pnpm typecheck && pnpm test && pnpm build
   ```
2. **Vercel Production Headers Check:**
   - Inspect `vercel.json:57` (and response header `Permissions-Policy` on `https://facelab-alpha.vercel.app`) to verify `camera=(self)` rather than `camera=()`.
   - Verify `apps/web/index.html` metadata passes `apps/web/tests/index-html.test.ts` and `@mediapipe/tasks-vision` remains `0.10.35` (`dependency-pin.test.ts`).
3. **End-to-End Flow Checks (Vitest + Chrome E2E):**
   - **Invite link while logged out:** Visit `/invite/TESTCODE` → preview renders → click Sign In → redirects to `/auth?next=/invite/TESTCODE` → after sign-in, returns to `/invite/TESTCODE` and completes join.
   - **Prod vs Local mode:** Build with `VITE_APP_MODE=production` (with mock cloud env) and verify `/` shows Landing Page when signed out and Dev Role Switcher is absent; build with `VITE_APP_MODE=local` and verify local sandbox works offline without login.
   - **Security Negative Test:** Attempt `supabase.from('profiles').update({ role: 'admin' }).eq('id', uid)` as a regular user → MUST return Postgres `42501` (`permission denied` / trigger exception).

### 5.3 Invalidation Conditions
This architecture must be revisited if:
- The user decides to enable paid services (e.g., Stripe checkout, paid Mux/Cloudflare Stream video hosting, or hosted NestJS API) — in which case `docs/commercial-architecture.md` billing webhooks & custom JWT claims hooks would layer directly onto `public.profiles`.
- The FaceLab Supabase project is migrated to a different org/project ref (`mvykxkozrvbpammlubxj` changes) — only the GitHub Secret `SUPABASE_PROJECT_ID` and Vercel `FACELAB_SUPABASE_*` env vars need updating, and all idempotent migrations will bootstrap the new DB from scratch in one workflow run.
