# Explorer 3 Handoff Report (`m1v2_explorer_r1_3`) — RBAC/Admin, Social Schema, Seed, Cross-Migration Ordering & Client DB Contracts

**Executive Summary:**
Deep inspection of all existing client DB queries (`sharedSets.ts`, `Groups.tsx`, `Rate.tsx`, `Account.tsx`, `Community.tsx`), all 3 legacy migrations (`20261205`–`20261207`), and `supabase/tests/*` uncovered **12 critical PostgreSQL/Supabase migration & security traps** that would silently break RLS tests, double-run idempotency, account deletion, or privilege isolation if overlooked. Below is the exact, zero-speculation blueprint for `20261205`–`20261217`, `stub.sql`, `run.sh`, and the 3 SQL test suites (`shared_sets.test.sql`, `rbac_admin.test.sql`, `social_platform.test.sql`).

---

## 1. Observation

### 1.1 Existing Client Database & Storage Contracts (Exact Citations)
A full `grep -rn '\.from(\|\.rpc(\|storage\.from(' apps/web/src/` verified that **only 4 files** interact with Supabase DB/Storage:

1. **`apps/web/src/lib/sharedSets.ts`** & **`apps/web/src/pages/Groups.tsx`**:
   - **Tables & exact columns queried:**
     - `rating_sets`: `id,owner_id,name,created_at` (`sharedSets.ts:424,457,497,617`) — insert relies on `owner_id default auth.uid()`.
     - `rating_set_members`: `set_id,user_id,joined_at` (`sharedSets.ts:433,498,605`). Note: `leaveGroup` (`L604-613`) relies on `.delete()...select("set_id")` returning `[]` when RLS prevents owner from leaving (`owner_cannot_leave`).
     - `rating_set_invites`: `code,set_id,created_by,expires_at,max_uses,uses,created_at` (`sharedSets.ts:472-481,520-523`) — insert relies on `created_by default auth.uid()`, passes 8-char uppercase `code` (`INVITE_CODE_ALPHABET`, `L9-10,467`).
     - `set_photos`: `set_id,photo_id,added_by,consent_to_set,consent_at` (`sharedSets.ts:501,566-579`) — insert relies on `added_by default auth.uid()`.
     - `photos`: `id,owner_id,sex,storage_path,created_at` (`sharedSets.ts:504`).
     - `comparisons`: `id,rater_id,winner_id,loser_id,set_id,created_at` (`sharedSets.ts:506-509,591-598`) — insert relies on `rater_id default auth.uid()`.
   - **RPC called:** `join_rating_set({ p_code: code })` (`sharedSets.ts:490`) returning `uuid` (`set_id`). `normalizeInviteCode()` (`L133-138`) strips whitespace/hyphens and uppercases, whereas `supabase/tests/shared_sets.test.sql:50-52,59` uses lowercase hyphenated codes (`'good-code'`, `'one-use'`, `'old-code'`).
   - **Storage invariant (HARD TEST LOCK):** `apps/web/tests/groups.test.tsx:215-278` enforces that `sharedSets.ts:362` fetches group photos strictly via RLS-checked `storage.from("photos").download(path)` (NEVER `createSignedUrls`), with `URL.revokeObjectURL` cleanup (`PROJECT.md:18,98,134`).
   - **Missing member-profile join:** `rating_set_members.user_id` references `auth.users(id)` (`20261206000000_shared_sets.sql:22`), not `public.profiles(id)`. M3/M6 will fetch member profiles by `.from("profiles").select(...).in("id", memberIds)` — which requires fellow group members to be able to read each other's active `profiles` rows even when a member has `is_public = false`.
2. **`apps/web/src/pages/Rate.tsx`**:
   - Queries `photos` (`id,sex,storage_path,created_at`, `L53`), `comparisons` (`winner_id,loser_id`, `L54`), inserts `photos` (`storage_path, sex, consent_given: true`, `L183`), deletes `photos` (`L199`), inserts/deletes private `comparisons` (`set_id` omitted/`null`, `L212,225`).
   - Uses `storage.from("photos")` (`createSignedUrls` `L65,77,118`, `list` `L91`, `upload` `L176,178`, `remove` `L180,185,196`).
   - `apps/web/src/lib/cloudPhotos.ts:4-5`: hardcodes `PHOTO_LIMIT = 60`, `COMPARISON_LIMIT = 5000` matching `20261207000000_limits_and_account_deletion.sql:8,20`.
3. **`apps/web/src/pages/Account.tsx`**:
   - `L251-262`: Removes files in `storage.from("photos")` under `${user.id}/`, then calls `client.rpc("delete_my_account")` (zero arguments!).
   - `supabase/tests/limits_and_deletion.test.sql:64` explicitly asserts:
     `pg_get_function_arguments('public.delete_my_account'::regproc) = ''` — **zero-argument signature is a hard invariant**.
   - `20261207000000_limits_and_account_deletion.sql:32-33` & `docs/cloud-setup.md:54`: Supabase blocks SQL `DELETE FROM storage.objects` via internal storage protection; clients MUST remove Storage files via the Storage API (`photos`, `avatars`, `social-media`) BEFORE calling `delete_my_account()`.
4. **`apps/web/src/pages/Community.tsx` & `apps/web/src/lib/shareLink.ts`**:
   - `Community.tsx:140-504` defines **10 bilingual EN/PL guides** (`COMMUNITY_GUIDES`) with exact IDs (`skin-barrier-retinoid-spf`, `lean-cheek-jaw-definition`, `posture-neck-alignment`, `grooming-brows-hair-framing`, `under-eye-sleep-recovery`, `lighting-focal-length-craft`, `standardized-checkin-cadence`, `bone-orbital-canthal-limits`, `mandible-gonial-ramus-limits`, `symmetry-asymmetry-awareness`), `timeHorizon`, `actionable`, `steps`, `honestNote`, and in-app `links`. Reusing these exact slugs in `20261217000000_seed_guides_and_products.sql` preserves bookmark continuity with existing `localStorage` (`facelab.community.bookmarks.v1`, `L34`).
   - `shareLink.ts:19-33` defines zero-photo `ShareCardPayload` (`{ v: 1, scaleLabel, scaleMin, scaleMax, decimals, display, tier, partial, name?, note?, theme, pillars: [{ id, label, score }], createdAt }`) — exact payload shape stored in `social_posts.scan_summary jsonb`.
   - `docs/commercial-architecture.md:145-165` defines `biometric_consents` with `consent_type in ('age_18_plus', 'cloud_photo_storage', 'shared_group_display', 'external_vision_ai', 'calibration_dataset')`.

### 1.2 Existing `supabase/tests/` Mechanics & Gaps Observed
- **`supabase/tests/stub.sql:3-18`**:
  - `auth.users` has ONLY `(id uuid primary key)` — lacks `email` and `raw_user_meta_data` columns needed by the `profiles` provisioning trigger.
  - `storage.foldername(n text)` (`L10`) uses `string_to_array(n, '/')`, which differs slightly from real Supabase on root paths without `/` (returning `ARRAY[n]` instead of `'{}'`).
  - `anon` has **NO** `SELECT` privilege on `public` tables (`L16` grants only to `authenticated`) and **NO** `SELECT` on `storage.objects` (`L18` grants `select, insert, delete` only to `authenticated` — also missing `update` for `avatars` upserts!). In real Supabase, both `anon` and `authenticated` hold table/storage grants gated by RLS and explicit column revokes.
- **`supabase/tests/limits_and_deletion.test.sql:22` & `shared_sets.test.sql:26`**:
  - Both insert users with `insert into auth.users (id) select tests.uid(i) ...` — `email` and `raw_user_meta_data` are `NULL`!
  - Both switch roles via `set role authenticated;` while connected as `psql -U postgres` (`L4-9` / `L5-10`) — meaning `session_user` stays `'postgres'` while `current_user` becomes `'authenticated'`!
  - `shared_sets.test.sql:3,24` grants `schema tests` only to `authenticated` (not `anon`) and omits `drop schema tests cascade;` at EOF (`L131`).
- **`supabase/tests/run.sh:15-18`**:
  - Runs all migrations once into one DB `t`, then runs all `*.test.sql` sequentially in that same DB `t`. No double-run idempotency pass and no per-test DB isolation.
- **VM Postgres Probe (read-only):** `psql`/`initdb` are not currently installed (`/usr/lib/postgresql` absent), while `apt-cache policy postgresql` confirms Ubuntu 24.04 (`noble`) candidate `16+257build1.1` is indexed. All SQL must be 100% compatible with PostgreSQL 15, 16, and 17.

---

## 2. Logic Chain — All Subtle PostgreSQL / Supabase Pitfalls & Exact Solutions

### Pitfall 1: Cross-Migration Table Ordering (`20261214` referencing `20261215` & `20261216` tables)
- **Trap:** `20261214000000_profiles_rbac_admin.sql` defines `auto_quarantine_severe_report()` (trigger on `moderation_reports`), `admin_moderate_content()`, and `admin_get_dashboard_stats()` BEFORE `social_posts`/`social_comments` (`20261215`) and `forum_threads`/`forum_replies`/`curated_guides`/`curated_products`/`product_reviews` (`20261216`) exist. Static SQL referencing those tables fails with `42P01` if `20261214` is run/tested independently or statically validated.
- **Solution:** Use `pg_catalog.to_regclass('public.<table>') is not null` + `EXECUTE '<static allowlisted SQL>' USING p_target_id` (zero dynamic identifier interpolation — strictly hardcoded allowlist `IF/ELSIF` branches with `$1` bind params!).
  - **`auto_quarantine_severe_report()` (`AFTER INSERT ON public.moderation_reports`)**:
    - Fires when `new.reason in ('minor_suspected', 'non_consensual')`.
    - Branches for `'post'` (`public.social_posts`: `is_quarantined = true, updated_at = now()`), `'comment'` (`public.social_comments`: `is_quarantined = true`), `'thread'` (`public.forum_threads`: `is_quarantined = true`), `'reply'` (`public.forum_replies`: `is_quarantined = true`), `'review'` (`public.product_reviews`: `is_quarantined = true`).
    - Also inserts an audit record (`actor_id = null, actor_role = 'system', action = 'auto_quarantine', target_type = new.target_type, target_id = new.target_id, reason = new.reason, metadata = jsonb_build_object('report_id', new.id, 'reporter_id', new.reporter_id)`).
  - **`admin_moderate_content(p_target_type text, p_target_id uuid, p_action text, p_reason text default null)`**:
    - Requires `private.is_moderator_or_admin()` (`42501`).
    - Strict allowlist mapping `(target_type, action)` across `post`, `comment`, `thread`, `reply`, `review`, `guide`, `product`, `group` for actions `quarantine | restore | pin | unpin | lock | unlock | feature | unfeature | delete` (soft-delete `is_deleted = true` for `post`/`comment`; hard `delete` for `thread`/`reply`/`review`/`guide`/`product`/`group`; `is_published = false/true` for `quarantine/restore` on `guide`/`product`).
    - Checks `to_regclass(...) is not null` (`42P01` if missing), checks `GET DIAGNOSTICS v_rows = ROW_COUNT;` (`P0002` if 0 rows so phantom audit logs are never written), then inserts into `public.admin_audit_logs`.
  - **`admin_get_dashboard_stats()`**:
    - Requires `private.is_moderator_or_admin()` (`42501`).
    - Initializes all counters to `0`, conditionally runs `EXECUTE 'select count(*) from public.<table> ...'` only when `pg_catalog.to_regclass('public.<table>') is not null`, and returns one consistent JSONB payload (`users_total, users_active, users_suspended, users_banned, moderators_count, admins_count, reports_open, reports_total, posts_total, posts_quarantined, reels_total, threads_total, guides_published, products_published, groups_total, audit_logs_24h`).

### Pitfall 2: Double-Run Idempotency Interactions Across Legacy & New Migrations
- **Trap A (`20261205` vs `20261207` bucket limit):** `20261205000000:51` sets `photos` bucket `file_size_limit = 5242880`, then `20261207000000:30` tightens it to `1048576`. On standalone re-run of `20261205`, `excluded.file_size_limit` would loosen the limit back to 5 MB.
  - **Fix:** In `20261205000000`, set `file_size_limit = least(coalesce(storage.buckets.file_size_limit, excluded.file_size_limit), excluded.file_size_limit)`.
- **Trap B (`20261205` vs `20261206` replaced `comparisons` policies):** `20261206000000:166,185` drops `"comparisons: rater adds"` and `"comparisons: rater reads"` created by `20261205000000:39-45` and replaces them with set-aware policies. On Pass 2 (or standalone re-run of `20261205`), recreating those legacy policies would temporarily or permanently reopen private/shared vote leakage.
  - **Fix:** In `20261205000000`, guard creation of `"comparisons: rater reads"` / `"comparisons: rater adds"` in a `DO $$ ... $$` block that skips if `"comparisons: rater reads private votes"` / `"comparisons: rater adds privately"` already exist. And in `20261206000000`, use `drop policy if exists` on both old and new policy names.
- **Trap C (`20261206` vs `20261214` `rating_sets` / `join_rating_set` active-account guard):** `20261214000000` upgrades `"sets: anyone signed in creates"` and `join_rating_set` to require `private.is_active_account()` so banned users cannot create/join groups (`SCOPE.md:24`). On standalone re-run of `20261206`, unconditionally dropping & recreating `"sets: anyone signed in creates"` without `is_active_account()` would strip the ban guard.
  - **Fix:** In `20261206000000`, inside a `DO $$ ... $$` block, if `pg_catalog.to_regprocedure('private.is_active_account()') is not null`, include `and (select private.is_active_account())` (or skip overwriting when `20261214` is already installed), AND in `20261214000000` explicitly `drop policy if exists` + `create policy` with `private.is_active_account()` + `create or replace function public.join_rating_set(text)` with `if not private.is_active_account() then raise exception ... using errcode = '42501'; end if;`.

### Pitfall 3: PostgreSQL Column-Level `REVOKE UPDATE` Trap & Superuser vs `authenticated` Trigger Trap
- **Trap A (Column `REVOKE UPDATE` silently does nothing when table-level `UPDATE` is held!):**
  - Both real Supabase and `stub.sql:16` grant table-level `ALL` (including `UPDATE`) on `public` tables to `authenticated`.
  - In PostgreSQL, if a role holds table-level `UPDATE`, running ONLY `REVOKE UPDATE (role, status, ...) ON public.profiles FROM authenticated, anon;` **DOES NOT revoke table-level `UPDATE`** — column checks are bypassed when table-level privilege exists!
  - **Fix (Required on `profiles` AND on `social_posts`, `social_comments`, `forum_threads`, `forum_replies`, `forum_votes`, `product_reviews`):**
    Always **revoke at the table level FIRST**, then **grant only explicit safe columns**:
    ```sql
    revoke update on public.profiles from public, anon, authenticated;
    grant update (
      username, display_name, avatar_url, bio, locale, goals,
      age_confirmed_18_plus, onboarding_completed, is_public, updated_at
    ) on public.profiles to authenticated;
    revoke insert, delete on public.profiles from public, anon, authenticated;
    ```
    Similarly:
    - `social_posts`: `revoke update` → `grant update (title, body, pillar, tags, is_deleted)` (prevents authors from setting `is_pinned`, un-quarantining, or inflating `likes_count/comments_count/bookmarks_count`!).
    - `social_comments`: `revoke update` → `grant update (body, is_deleted)`.
    - `forum_threads`: `revoke update` → `grant update (title, body, tags)` (prevents setting `is_pinned`, `is_locked`, `is_solved`, `solved_reply_id`, `is_quarantined`, `upvotes_count`, `replies_count`).
    - `forum_replies`: `revoke update` → `grant update (body)` (prevents setting `is_solution`, `is_quarantined`, `upvotes_count`).
    - `forum_votes`: `revoke update` → `grant update (value)` (prevents repointing `target_type`/`target_id`).
    - `product_reviews`: `revoke update` → `grant update (rating, pros, cons, body)` (prevents un-quarantining).
- **Trap B (`session_user` vs `current_user`, `SECURITY INVOKER`, and GUC Spoofing in `protect_profile_privileged_columns`):**
  - During `supabase/tests/run.sh`, `psql -U postgres` runs `set role authenticated;`. Here `session_user` is STILL `'postgres'`, while `current_user` is `'authenticated'`. Checking `session_user` would completely disable the trigger during tests!
  - Marking the trigger `SECURITY DEFINER` (owned by `postgres`) would make `current_user = 'postgres'` inside the trigger, also disabling the check!
  - Checking `OR current_setting('facelab.allow_privileged_profile_update', true) = 'true'` WITHOUT restricting `current_user` lets any `authenticated` user spoof `SELECT set_config('facelab.allow_privileged_profile_update', 'true', true);`!
  - **Fix:** Declare `protect_profile_privileged_columns()` as **`SECURITY INVOKER`** (default), `set search_path = ''`, attached `BEFORE INSERT OR UPDATE ON public.profiles`:
    - Check `current_user in ('postgres', 'supabase_admin', 'service_role')` (NEVER `session_user`, NEVER bare GUC-only bypass!).
    - On `UPDATE`: if any of `role, status, status_reason, suspended_until` changed (`IS DISTINCT FROM`) and `current_user not in ('postgres', 'supabase_admin', 'service_role')`, raise `42501`.
    - On `INSERT`: if `role <> 'user' or status <> 'active' or status_reason is not null or suspended_until is not null` and `current_user not in ('postgres', 'supabase_admin', 'service_role')`, raise `42501`.
    - Inside `admin_set_user_role` and `admin_set_user_status` (`SECURITY DEFINER` owned by `postgres`): `current_user` IS `'postgres'`, AND they still call `perform pg_catalog.set_config('facelab.allow_privileged_profile_update', 'true', true);` as explicit defense-in-depth!
    - SQL Editor 1-line admin bootstrap (`update public.profiles set role = 'admin' where ...`) runs as `current_user = 'postgres'` (or `'supabase_admin'`) and succeeds cleanly!

### Pitfall 4: `anon` Permission Crash When RLS Policy References `private.*` or Revoked `public.*` Helpers
- **Trap:** PostgreSQL checks `USAGE` on schema and `EXECUTE` on EVERY function referenced in ANY policy applicable to the current role — even inside an `OR` branch that short-circuits!
  - If `public.social_posts` has a single `SELECT` policy `TO anon, authenticated USING ((not is_quarantined and not is_deleted) OR (select private.is_moderator_or_admin()))`, then `SET ROLE anon; SELECT * FROM public.social_posts;` crashes with `42501: permission denied for schema private`!
  - Equally, on `storage.objects`: if `"photos bucket: fellow set members read"` (which calls `public.path_visible_in_my_sets(name)`) lacks `TO authenticated` (defaulting to `TO PUBLIC`) after revoking `EXECUTE` from `anon`, then `SET ROLE anon; SELECT * FROM storage.objects WHERE bucket_id = 'avatars';` crashes with `42501: permission denied for function path_visible_in_my_sets`!
- **Fix:**
  1. Add explicit `TO authenticated` to ALL policies in `20261205000000` and `20261206000000` (including all `"photos bucket: ..."` policies on `storage.objects`), and revoke `EXECUTE` on `is_set_member`, `photo_visible_in_my_sets`, `path_visible_in_my_sets` from `PUBLIC, anon` while granting to `authenticated`.
  2. In `20261214000000`: `REVOKE ALL ON SCHEMA private FROM PUBLIC, anon; GRANT USAGE ON SCHEMA private TO authenticated;`, and `GRANT EXECUTE` on `private.{current_user_role,is_admin,is_moderator_or_admin,is_active_account,shares_rating_set_with}` ONLY to `authenticated` (revoked from `PUBLIC, anon`).
  3. On EVERY public-readable table (`profiles`, `social_posts`, `social_comments`, `forum_threads`, `forum_replies`, `curated_guides`, `curated_products`, `product_reviews`, `storage.objects`), **split policies by role**:
     - Policy for `TO anon, authenticated`: pure boolean columns ONLY (`not is_quarantined and not is_deleted`, `is_published = true`, `bucket_id = 'avatars'`, etc.) — **ZERO calls to `private.*`**!
     - Separate Policy for `TO authenticated`: author self-read / mod-admin full-read calling `(select private.is_moderator_or_admin())` or `(select auth.uid())`!

### Pitfall 5: Auto-Provisioning `public.profiles` Trigger on `auth.users` with NULL `email` / `raw_user_meta_data`
- **Trap:** Existing tests (`limits_and_deletion.test.sql:22`, `shared_sets.test.sql:26`) run `insert into auth.users (id) ...` with `email = NULL` and `raw_user_meta_data = NULL`. Real OAuth/email signups can also have colliding email prefixes, non-ASCII characters (`Żółć`), 1-char prefixes (`a@b.com`), or malformed `raw_user_meta_data`. And live production `auth.users` already has pre-existing rows before `20261214000000` runs!
- **Fix:**
  1. Extend `supabase/tests/stub.sql` `auth.users` to `(id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb)`.
  2. Build `private.derive_unique_username(p_user_id uuid, p_preferred text, p_email text)`:
     - Normalizes `coalesce(preferred, split_part(email, '@', 1), '')` via `lower(regexp_replace(..., '[^a-zA-Z0-9_]+', '_', 'g'))`, trims leading/trailing `_`.
     - If length `< 3`, falls back to `'user_' || left(replace(p_user_id::text, '-', ''), 8)` (13 chars, guaranteed `^[a-z0-9_]{3,24}$` and unique for `tests.uid(1..N)`).
     - Clamps to 24 chars; loops on collision appending `'_' || left(uuid, 4)` (then random 6-hex on further collision) keeping total length `<= 24`.
  3. In `handle_new_user()` (`AFTER INSERT ON auth.users`, `SECURITY DEFINER`, `set search_path = ''`, preceded by `drop trigger if exists on_auth_user_created on auth.users;`):
     - Safely parses `age_confirmed_18_plus` via `lower(coalesce(new.raw_user_meta_data ->> 'age_confirmed_18_plus', '')) = 'true'` (never casts arbitrary text to `boolean` directly!).
     - Copies `avatar_url`/`picture` only if `~* '^https://'`.
     - Inserts with `ON CONFLICT (id) DO NOTHING`, wrapped in `EXCEPTION WHEN unique_violation` fallback (`'user_' || left(replace(new.id::text, '-', ''), 12)`) so concurrent signups never fail!
  4. Append an idempotent `DO $$ ... END $$;` backfill in `20261214000000` inserting profiles for any `auth.users u left join public.profiles p on p.id = u.id where p.id is null`.

### Pitfall 6: Storage Bucket RLS & `storage.foldername()` Fidelity in `stub.sql`
- **Trap:** `stub.sql:10` implements `storage.foldername(n)` as `string_to_array(n, '/')`, which treats root-level `'uid'` (without `/`) as having folder `'uid'`, whereas real Supabase returns `'{}'`. Also `stub.sql:18` lacks `UPDATE` for `authenticated` and `SELECT` for `anon` on `storage.objects`.
- **Fix:**
  - Upgrade `stub.sql`:
    - `storage.foldername(n text)`: `select case when position('/' in n) = 0 then '{}'::text[] else (string_to_array(n, '/'))[1:array_length(string_to_array(n, '/'), 1) - 1] end` (exact parity with real Supabase!).
    - `alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;`
    - `grant select on storage.objects to anon;`
    - `grant select, insert, update, delete on storage.objects to authenticated;`
  - In `20261215000000_social_feed_and_reels.sql`:
    - `avatars` bucket: `public = true, file_size_limit = 307200` (300 KB), `array['image/jpeg', 'image/png', 'image/webp']`. Policies: `anon, authenticated` `SELECT`; `authenticated` `INSERT`/`UPDATE` requiring `(storage.foldername(name))[1] = (select auth.uid())::text and (select private.is_active_account())`; `authenticated` `DELETE` requiring `(storage.foldername(name))[1] = (select auth.uid())::text` (no `is_active_account()` on `DELETE` so suspended/banned users can exercise GDPR erasure!).
    - `social-media` bucket: `public = true, file_size_limit = 8388608` (8 MB), `array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']`. Policies: `anon, authenticated` `SELECT`; `authenticated` `INSERT` requiring owner folder + `is_active_account()`; `authenticated` `DELETE` requiring owner folder OR `private.is_moderator_or_admin()`.

### Pitfall 7: `delete_my_account()`, FK Cascade Graph, Circular FKs & Append-Only Audit Trigger Interaction
- **Traps Found:**
  1. **Circular FK between `forum_threads` and `forum_replies`**: `forum_replies.thread_id -> forum_threads(id) ON DELETE CASCADE` AND `forum_threads.solved_reply_id -> forum_replies(id)` MUST be added AFTER `forum_replies` is created (via idempotent `DO $$ ... $$` checking `pg_constraint`) with **`ON DELETE SET NULL`**, or deleting a solved reply/thread fails with `23503`!
  2. **Audit/Report/Guide FKs MUST be nullable + `ON DELETE SET NULL`**: `moderation_reports.reporter_id`, `moderation_reports.handled_by`, `admin_audit_logs.actor_id`, `curated_guides.author_id` — preserves moderation history & official guides when an account is deleted, without blocking `DELETE FROM auth.users`!
  3. **Append-only trigger on `admin_audit_logs` vs FK `ON DELETE SET NULL`**: When an admin/mod account is deleted from `auth.users`, Postgres's FK `ON DELETE SET NULL` executes an internal `UPDATE` on `admin_audit_logs` setting `actor_id = NULL`. An unconditional `BEFORE UPDATE` exception trigger would **crash `delete_my_account()`**!
     - **Fix:** `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.admin_audit_logs FROM public, anon, authenticated;` + NO write RLS policies + `BEFORE UPDATE OR DELETE` trigger that ONLY permits the exact FK nullification (`tg_op = 'UPDATE'`, `old.actor_id is not null`, `new.actor_id is null`, and ALL other columns unchanged!).
  4. **Counter triggers during `delete_my_account()` & cross-user writes**: Every counter/rating trigger (`social_comments`, `social_likes`, `social_bookmarks`, `forum_replies`, `forum_votes`, `product_reviews`) MUST be **`SECURITY DEFINER SET search_path = ''`** so liking/commenting/voting on ANOTHER user's post or cascading a user's deletion can update the surviving parent row cleanly despite RLS!
  5. **Last-admin lock & zero-argument invariant in `delete_my_account()`**:
     - Keep signature strictly `public.delete_my_account() returns void` (zero args — required by `limits_and_deletion.test.sql:64`).
     - Reject deleting the last remaining admin (`if exists (select 1 from public.profiles where id = v_uid and role = 'admin') and (select count(*) from public.profiles where role = 'admin' and id <> v_uid) = 0 then raise exception ... using errcode = 'check_violation'; end if;`).
     - Never execute `delete from storage.objects` in SQL (real Supabase rejects it).

### Pitfall 8: Counter/Rating/Vote/FTS & Solution RPC Subtle Edge Cases
- **`forum_votes` `+1 <-> -1` update delta:** `TG_OP = 'UPDATE'` MUST apply `new.value - old.value` (`-2` or `+2`), NEVER `-1` / `+1`, and `upvotes_count` MUST NOT be clamped at `0` (net integer score can be negative so undo/delete never drifts!).
- **`social_comments` & `forum_replies` soft-delete/quarantine visibility transitions:** Counter triggers MUST run `AFTER INSERT OR UPDATE OR DELETE` and compute `old_visible` vs `new_visible` (`not is_quarantined [and not is_deleted]`), adjusting `+1` / `-1` only on visibility state flips! Also if a solved `forum_reply` is deleted or quarantined, clear `forum_threads.is_solved = false, solved_reply_id = null`.
- **`product_reviews` `avg_rating` & `reviews_count`:** Recalculate exact aggregate (`count(*)`, `coalesce(round(avg(rating)::numeric, 2), 0)::numeric(3,2)`) over `where product_id = v_pid and not is_quarantined` on `AFTER INSERT OR UPDATE OR DELETE` — zero incremental drift! Index `(product_id) where not is_quarantined`.
- **`forum_threads` FTS `GENERATED ALWAYS AS (...) STORED` immutability trap:**
  - 1-arg `to_tsvector(text)` and `array_to_string(tags, ' ')` are `STABLE`, NOT `IMMUTABLE` — using them in a generated column throws **`42P17: generation expression is not immutable`**!
  - **Fix:** Use strictly 2-arg `IMMUTABLE` `'simple'` config (works for BOTH English and Polish!):
    ```sql
    tsv tsvector generated always as (
      setweight(to_tsvector('simple', coalesce(title, '')), 'A')
      || setweight(to_tsvector('simple', coalesce(body, '')), 'B')
    ) stored
    ```
    with GIN index on `tsv` + separate GIN index on `tags`.
- **`mark_forum_solution(p_thread_id uuid, p_reply_id uuid)`:**
  - Verify `auth.uid() is not null`, `private.is_active_account()`, lock thread `FOR UPDATE`, verify caller is thread author OR `private.is_moderator_or_admin()`, block non-mod if thread `is_locked`, allow `p_reply_id is null` to unmark, and when non-null verify reply exists with `thread_id = p_thread_id AND not is_quarantined` (prevents cross-thread hijack!), atomically clear previous `is_solution = true` on the thread, set `new.is_solution = true` and `thread.{is_solved=true, solved_reply_id=p_reply_id}`.
- **`INSERT` RLS defaults enforcement & locked/quarantined parent checks:**
  - All user-authored `INSERT` policies MUST check `(select private.is_active_account())` AND force zeroed counters/flags (`not is_pinned and not is_quarantined and not is_deleted and likes_count = 0 ...`), AND `social_comments`/`social_likes` verify parent post is not quarantined/deleted, AND `forum_replies` verifies parent thread is neither `is_locked` nor `is_quarantined`!
- **`social_posts.scan_summary` zero-photo DB guard:** `check (scan_summary is null or (jsonb_typeof(scan_summary) = 'object' and scan_summary::text !~* 'data\s*:\s*image'))`.
- **Free-Tier Quota Triggers (`SECURITY DEFINER`, mods/admins exempt):**
  - `social_posts`: max 20 posts/24h, max 30 non-deleted media posts total, max 3 non-deleted `video_provider = 'storage'` clips (plus CHECK `video_provider <> 'storage' or video_duration_sec is null or video_duration_sec between 1 and 15`).
  - `social_comments`: max 100 comments/24h.
  - `forum_threads` / `forum_replies`: max 15 threads/24h, max 100 replies/24h.
  - `moderation_reports`: max 20 reports/24h + partial unique index `(reporter_id, target_type, target_id) where status in ('open', 'reviewing') and reporter_id is not null`.
- **`preview_rating_set_invite(p_code text)` (`20261214000000`):**
  - Executable by `anon` & `authenticated` (`SECURITY DEFINER`, `set search_path = ''`).
  - Exact PK match `where code = btrim(p_code)` first, fallback to `upper(code) = upper(btrim(p_code))` (handles both `'good-code'` and case-insensitive `/invite/a7k9m2p4`!).
  - When invalid, expired (`expires_at < now()`), or exhausted (`uses >= max_uses`): returns `{ valid: false, set_id: null, set_name: null, owner_username: null, owner_display_name: null, owner_avatar_url: null, member_count: 0, expires_at: null, uses_remaining: 0, already_member: false }` (ZERO leakage of set name/owner/members!).
  - When valid: `LEFT JOIN public.profiles p ON p.id = s.owner_id`, returns exact contract from `PROJECT.md:95` (`already_member` is `false` for `anon`, exact membership bool for `authenticated`).
- **`curated_guides` & `curated_products` Seed (`20261217000000`):**
  - 10 bilingual EN/PL guides using the exact 10 slugs from `Community.tsx:140-504`, with `content_en` / `content_pl` JSONB shape `{ timeHorizon, actionable, honestNote, steps: [{ id: "step-1", title, detail }, ...], links: [{ to, label }] }` so `user_guide_progress.completed_steps text[]` stores exact stable step IDs (`["step-1", "step-2"]`).
  - 14 evidence-based curated products across `skincare` (5), `hair_grooming` (3), `jaw_posture` (2), `style` (2), `photo_gear` (2), balanced across `budget`/`mid`/`premium`, `https://`-only `info_url`, zero affiliate/checkout flows, zero pseudoscience, zero fake social posts or reviews, 100% `ON CONFLICT (slug) DO NOTHING`.

---

## 3. Caveats

1. **Foreign Key Index Completeness:** Every FK column across `20261205`–`20261216` should have an index (`photos(owner_id)`, `rating_sets(owner_id)`, `rating_set_invites(set_id, created_by)`, `set_photos(added_by)`, `biometric_consents(user_id, created_at desc)`, `moderation_reports(status, created_at desc)`, `moderation_reports(reporter_id)`, `moderation_reports(handled_by)`, `admin_audit_logs(created_at desc)`, `admin_audit_logs(actor_id)`, `social_posts` composite keyset indexes, `social_comments(post_id, created_at)`, `social_comments(author_id)`, `social_comments(parent_id)`, `social_likes(post_id)`, `social_bookmarks(target_type, target_id)`, `user_follows(following_id)`, `forum_threads` keyset + GIN `tsv` + GIN `tags` + `(author_id)`, `forum_replies(thread_id, created_at)`, `forum_replies(author_id)`, `forum_votes(target_type, target_id)`, `curated_guides(author_id)`, `user_guide_progress(guide_id)`, `product_reviews(product_id) where not is_quarantined`, `product_reviews(author_id)`). This prevents lock amplification on `ON DELETE CASCADE` / `ON DELETE SET NULL`.
2. **`private` Schema & PostgREST:** `supabase/config.toml` MUST keep `[api] schemas = ["public", "graphql_public"]` (do NOT expose `private`!) while granting `USAGE ON SCHEMA private TO authenticated` so RLS policies can call `private.*` functions cleanly.
3. **`admin_list_users` Return Type & `CREATE OR REPLACE FUNCTION`:** Changing a function's `RETURNS TABLE(...)` signature later requires `DROP FUNCTION`, so lock `admin_list_users` columns cleanly now: `(id uuid, username text, display_name text, email text, avatar_url text, role public.app_role, status public.account_status, status_reason text, suspended_until timestamptz, locale text, age_confirmed_18_plus boolean, onboarding_completed boolean, is_public boolean, created_at timestamptz, updated_at timestamptz)` with `CREATE OR REPLACE FUNCTION`.
4. **`admin_set_user_status` / `admin_set_user_role` Self-Targeting & Race Conditions:** Always lock `SELECT id FROM public.profiles WHERE role = 'admin' FOR UPDATE` before counting remaining admins to eliminate concurrent last-admin demotion races; forbid calling `admin_set_user_status` on `auth.uid()` itself.
5. **Local Postgres Availability in VM:** `postgresql` is not preinstalled yet, so M1 Worker should install `postgresql` (`sudo apt-get update && sudo apt-get install -y --no-install-recommends postgresql`) if outbound apt works and execute `supabase/tests/run.sh` locally (plus CI `.github/workflows/ci.yml` `database` job runs it on every PR).

---

## 4. Conclusion

Implementing the exact safeguards above eliminates every single cross-migration ordering crash, double-run idempotency regression, column-grant bypass, `session_user` test blindspot, `anon` schema permission crash, circular FK delete error, audit-log cascade deadlock, FTS immutability error, and vote/counter drift across `20261205`–`20261217`. All existing client queries (`sharedSets.ts`, `Groups.tsx`, `Rate.tsx`, `Account.tsx`, `Community.tsx`) and existing unit/SQL invariants (`groups.test.tsx` `storage.download()`, `limits_and_deletion.test.sql` zero-arg `delete_my_account()`, `shared_sets.test.sql` full suite) stay 100% preserved while giving M3/M4/M6 a rock-solid, zero-cost Supabase Free Tier database foundation.

---

## 5. Verification Method

### 5.1 Upgraded `supabase/tests/run.sh` (3-Pass Runner)
1. **Pass 1:** Create `t_template`, apply `tests/stub.sql`, apply all `migrations/*.sql` in sorted order with `ON_ERROR_STOP=1`.
2. **Pass 2 (Double-Run Idempotency Gate):** Re-apply all `migrations/*.sql` a **second time** on `t_template` with `ON_ERROR_STOP=1` — MUST exit `0` with zero `42P07 / 42710 / 42723 / 42701 / 42704 / 42P17` errors.
3. **Pass 3 (Isolated Per-File Execution):** For each `tests/*.test.sql`, `CREATE DATABASE t_test_<n> TEMPLATE t_template;`, execute test with `ON_ERROR_STOP=1`, then `DROP DATABASE t_test_<n>;`.

### 5.2 Complete SQL Test Matrix (All 4 Test Files Must Pass)
1. **`supabase/tests/limits_and_deletion.test.sql` (Existing — Zero Regressions):**
   - Photo 60-limit, comparison 5000-limit, `delete_my_account()` cascades own rows cleanly without touching others, `pg_get_function_arguments('public.delete_my_account'::regproc) = ''`, `anon` refused.
2. **`supabase/tests/shared_sets.test.sql` (Existing + `preview_rating_set_invite` Additions):**
   - All existing lines 1–131 pass unchanged.
   - Additions (with `grant usage/execute` on `schema tests` to `authenticated, anon`):
     - `anon` previews valid `'good-code'` AND case-insensitive `'GOOD-CODE'` -> `valid = true`, `set_name = 'Znajomi'`, `owner_username` populated, `member_count = 2`, `uses_remaining = 9`, `already_member = false`.
     - `anon` previews expired `'old-code'`, exhausted `'one-use'`, and bogus `'nope'` -> `valid = false`, `set_name` NULL (zero leak).
     - `authenticated` member (`u2`) -> `valid = true`, `already_member = true`; stranger (`u3`) -> `valid = true`, `already_member = false` and still sees 0 rows in `rating_sets`/`photos`.
3. **`supabase/tests/rbac_admin.test.sql` (NEW):**
   - Profile auto-provisioning with NULL email/metadata, colliding email prefixes, non-ASCII email -> unique valid `^[a-z0-9_]{3,24}$` usernames.
   - 3-layer anti-escalation: `authenticated` CANNOT `UPDATE` `role`/`status`/`status_reason`/`suspended_until`, CANNOT bypass via `set_config('facelab.allow_privileged_profile_update', 'true', true)`, CANNOT `INSERT` forged admin profile, CAN update own safe columns, CANNOT update another user's profile.
   - Superuser SQL Editor bootstrap (`UPDATE public.profiles SET role = 'admin'`) succeeds; last-admin lock blocks demoting OR deleting (`delete_my_account()`) the sole admin.
   - Role hierarchy: regular user refused on all `admin_*` RPCs; `anon` refused on all `admin_*` and `private.*`; moderator refused on `admin_set_user_role` and refused from suspending/banning admins or other mods; moderator CAN suspend regular user with future `suspended_until`; expired suspension automatically restores write access (`is_active_account() = true`).
   - Banned user blocked from inserting `rating_sets`, `social_posts`, `social_comments`, `forum_threads`, `forum_replies`, `product_reviews`, `moderation_reports`, and `join_rating_set`, yet CAN read own profile and CAN execute `delete_my_account()` (zero FK errors across all 19 tables!).
   - Auto-quarantine: `minor_suspected` report immediately sets `social_posts.is_quarantined = true`; `non_consensual` report immediately sets `forum_threads.is_quarantined = true`; `spam` does NOT auto-quarantine; mod resolves report + restores content via `admin_resolve_report` & `admin_moderate_content`.
   - `admin_audit_logs`: invisible to regular users, visible to mods/admins, append-only (no `INSERT`/`UPDATE`/`DELETE` by authenticated/mod/admin), survives actor account deletion via `actor_id = NULL`.
   - `biometric_consents`: owner append & read only, no `UPDATE`/`DELETE`, cross-user isolated.
   - `profiles` visibility: public active readable by `anon`; `is_public = false` hidden from strangers, visible to self, mod/admin, AND fellow `rating_set_members`; banned profile hidden from `anon`/strangers.
   - `admin_get_dashboard_stats()` & `admin_list_users()` succeed for mod/admin, refused for regular user.
4. **`supabase/tests/social_platform.test.sql` (NEW):**
   - Double-run seed integrity: exact 10 published `curated_guides`, exact 14 published `curated_products`, all `info_url ~ '^https://'`, zero fake `social_posts`/`forum_threads`/`product_reviews`.
   - Storage RLS (`avatars`, `social-media`): `anon` reads public buckets (without hitting `path_visible_in_my_sets` error!), cannot read `photos`, cannot upload; authenticated user uploads/updates/deletes ONLY inside `<uid>/*`; banned user blocked from upload, allowed to delete own files.
   - Social Feed & Reels: `post`, `before_after`, `scan_share` (valid JSONB accepted, `data:image` rejected), `reel` (embed accepted, native `'storage'` `<= 15s` accepted, `> 15s` rejected); author cannot pin/un-quarantine/inflate likes; `likes_count`, `comments_count` (insert + soft-delete + quarantine + restore), `bookmarks_count` stay exact; quarantined/deleted posts hidden from `anon`/other users, visible to mod/admin; bookmarks strictly owner-isolated; follows block self-follow.
   - Free-tier quotas: 3 native `'storage'` reels allowed, 4th refused (YouTube embed still allowed); 20 posts/24h allowed, 21st refused; admin exempt.
   - Forum: FTS `tsv` matches both English (`retinoid`) and Polish (`żuchwa`); replies update `replies_count` & `last_activity_at`; `forum_votes` `+1 -> -1 -> +1 -> DELETE` keeps exact net `upvotes_count` (`+1 -> -1 -> +1 -> 0`) with owner-only `SELECT` and blocked `target_id` update; `mark_forum_solution` refuses stranger & cross-thread reply, allows author/mod to set & switch solution, clears `is_solved` if solved reply deleted/quarantined; locking thread blocks regular-user replies.
   - Curated Guides & Products: drafts hidden from `anon`/users, visible to mod/admin; regular users refused from writing catalogs, mod/admin allowed; `user_guide_progress` strictly owner-isolated; `product_reviews` unique `(product_id, author_id)` enforced and `avg_rating`/`reviews_count` stay exact across insert, rating update, quarantine, restore, and reviewer account deletion (`delete_my_account()`).
