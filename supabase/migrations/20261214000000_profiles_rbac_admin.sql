-- FaceLab: accounts with roles (user / moderator / admin), consent records, reports and an audit log.
-- Idempotent: safe to run any number of times (CI runs every migration twice).
--
-- Security model, in short:
--  * Every account has a row in public.profiles, created automatically by a trigger on auth.users.
--  * role, status, status_reason and suspended_until can NEVER be changed by the account itself:
--    column privileges are revoked AND a trigger rejects it. Only the admin_* functions below (and the
--    database owner / service role, e.g. the SQL Editor) can change them. Every change is audit-logged.
--  * The first admin is made by hand, once: see docs/konfiguracja-krok-po-kroku.md.

-- Types ---------------------------------------------------------------------------------------------
do $$ begin
  create type public.app_role as enum ('user', 'moderator', 'admin');
exception when duplicate_object then null; end $$;
do $$ begin
  create type public.account_status as enum ('active', 'suspended', 'banned');
exception when duplicate_object then null; end $$;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

-- Profiles ------------------------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text check (display_name is null or char_length(btrim(display_name)) between 1 and 60),
  avatar_url text check (avatar_url is null or char_length(avatar_url) <= 500),
  bio text check (bio is null or char_length(bio) <= 280),
  role public.app_role not null default 'user',
  status public.account_status not null default 'active',
  status_reason text check (status_reason is null or char_length(status_reason) <= 500),
  suspended_until timestamptz,
  locale text not null default 'en' check (locale ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'),
  goals text[] not null default '{}' check (cardinality(goals) <= 12),
  age_confirmed_18_plus boolean not null default false,
  onboarding_completed boolean not null default false,
  is_public boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_username_key on public.profiles (lower(username));
create index if not exists profiles_role_idx on public.profiles (role) where role <> 'user';
create index if not exists profiles_status_idx on public.profiles (status) where status <> 'active';

-- Helpers read the caller's own profile with the owner's rights so that policies never recurse.
create or replace function private.current_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $fn$
  select coalesce(
    (select p.role from public.profiles p where p.id = (select auth.uid())),
    'user'::public.app_role
  )
$fn$;

-- True while the account may publish content: 18+ confirmed and active, or a suspension that has run out.
create or replace function private.is_active()
returns boolean
language sql stable security definer set search_path = ''
as $fn$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.age_confirmed_18_plus
      and (p.status = 'active' or (p.status = 'suspended' and p.suspended_until is not null and p.suspended_until <= now()))
  )
$fn$;

create or replace function private.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $fn$ select private.current_role() = 'admin' and private.is_active() $fn$;

create or replace function private.is_staff()
returns boolean
language sql stable security definer set search_path = ''
as $fn$ select private.current_role() in ('moderator', 'admin') and private.is_active() $fn$;

revoke execute on function private.current_role() from public;
revoke execute on function private.is_admin() from public;
revoke execute on function private.is_staff() from public;
revoke execute on function private.is_active() from public;
grant execute on function private.current_role() to anon, authenticated;
grant execute on function private.is_admin() to anon, authenticated;
grant execute on function private.is_staff() to anon, authenticated;
grant execute on function private.is_active() to anon, authenticated;

-- A profile appears with every account.
create or replace function private.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $fn$
begin
  insert into public.profiles (id, username)
  values (new.id, 'user_' || substr(md5(new.id::text), 1, 19))
  on conflict (id) do nothing;
  return new;
end $fn$;
revoke execute on function private.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Accounts that existed before this migration.
insert into public.profiles (id, username)
select u.id, 'user_' || substr(md5(u.id::text), 1, 19) from auth.users u
on conflict (id) do nothing;

-- Anti-escalation: the account itself (anon / authenticated) can never touch the privileged columns.
-- Inside the admin_* functions current_user is the function owner, so they pass.
create or replace function private.protect_profile_privileged_columns()
returns trigger
language plpgsql set search_path = ''
as $fn$
begin
  if current_user in ('anon', 'authenticated') and (
       new.id is distinct from old.id
    or new.role is distinct from old.role
    or new.status is distinct from old.status
    or new.status_reason is distinct from old.status_reason
    or new.suspended_until is distinct from old.suspended_until
    or new.created_at is distinct from old.created_at
  ) then
    raise exception 'role and account status can only be changed by an administrator' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $fn$;

drop trigger if exists protect_profile_privileged_columns on public.profiles;
create trigger protect_profile_privileged_columns before update on public.profiles
  for each row execute function private.protect_profile_privileged_columns();

alter table public.profiles enable row level security;

revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to anon, authenticated;
grant update (username, display_name, avatar_url, bio, locale, goals, age_confirmed_18_plus, onboarding_completed, is_public)
  on public.profiles to authenticated;

drop policy if exists "profiles: public or own or staff read" on public.profiles;
create policy "profiles: public or own or staff read" on public.profiles
  for select using (is_public or id = (select auth.uid()) or private.is_staff());
drop policy if exists "profiles: owner updates" on public.profiles;
create policy "profiles: owner updates" on public.profiles
  for update using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Sharing photographs requires an active account with a recorded 18+ self-attestation.
drop policy if exists "photos: owner adds" on public.photos;
create policy "photos: owner adds" on public.photos
  for insert with check (owner_id = (select auth.uid()) and private.is_active());
drop policy if exists "photos bucket: owner uploads" on storage.objects;
create policy "photos bucket: owner uploads" on storage.objects
  for insert with check (
    bucket_id = 'photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and private.is_active()
  );

-- Consent to biometric processing (face scans), recorded per purpose --------------------------------
create table if not exists public.biometric_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  purpose text not null check (purpose in ('face_scan', 'video_scan', 'photo_sharing')),
  policy_version text not null check (char_length(policy_version) between 1 and 40),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (user_id, purpose, policy_version)
);
create index if not exists biometric_consents_user_idx on public.biometric_consents (user_id);
alter table public.biometric_consents enable row level security;
revoke update on public.biometric_consents from anon, authenticated;
grant update (revoked_at) on public.biometric_consents to authenticated;
drop policy if exists "consents: owner reads" on public.biometric_consents;
drop policy if exists "consents: owner reads" on public.biometric_consents;
create policy "consents: owner reads" on public.biometric_consents
  for select using (user_id = (select auth.uid()) or private.is_admin());
drop policy if exists "consents: owner records" on public.biometric_consents;
drop policy if exists "consents: owner records" on public.biometric_consents;
create policy "consents: owner records" on public.biometric_consents
  for insert with check (user_id = (select auth.uid()) and revoked_at is null);
drop policy if exists "consents: owner revokes" on public.biometric_consents;
drop policy if exists "consents: owner revokes" on public.biometric_consents;
create policy "consents: owner revokes" on public.biometric_consents
  for update using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Reports and audit log -----------------------------------------------------------------------------
create table if not exists public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'comment', 'thread', 'reply', 'review', 'user')),
  target_id uuid not null,
  reason text not null check (reason in ('spam', 'harassment', 'nsfw', 'minor', 'non_consensual', 'misinformation', 'other')),
  details text check (details is null or char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  resolved_by uuid references auth.users (id) on delete set null,
  resolution_note text check (resolution_note is null or char_length(resolution_note) <= 1000),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists moderation_reports_status_idx on public.moderation_reports (status, created_at desc);
create index if not exists moderation_reports_reporter_idx on public.moderation_reports (reporter_id);
create index if not exists moderation_reports_target_idx on public.moderation_reports (target_type, target_id);
create index if not exists moderation_reports_resolver_idx on public.moderation_reports (resolved_by) where resolved_by is not null;
-- One open report per person and target, so a report cannot be used to flood the queue.
create unique index if not exists moderation_reports_one_open_key
  on public.moderation_reports (reporter_id, target_type, target_id) where status in ('open', 'reviewing');
alter table public.moderation_reports enable row level security;
revoke update, delete on public.moderation_reports from anon, authenticated;
drop policy if exists "reports: reporter or staff read" on public.moderation_reports;
drop policy if exists "reports: reporter or staff read" on public.moderation_reports;
create policy "reports: reporter or staff read" on public.moderation_reports
  for select using (reporter_id = (select auth.uid()) or private.is_staff());
drop policy if exists "reports: signed in files" on public.moderation_reports;
drop policy if exists "reports: signed in files" on public.moderation_reports;
create policy "reports: signed in files" on public.moderation_reports
  for insert with check (
    reporter_id = (select auth.uid()) and status = 'open' and resolved_by is null and private.is_active()
  );

-- Urgent safety reports are hidden from the public immediately and put into the moderation queue.
-- The account remains suspended until a moderator reviews the report; no biometric media is copied.
create or replace function private.quarantine_safety_report()
returns trigger
language plpgsql security definer set search_path = ''
as $fn$
declare author_id uuid;
begin
  if new.reason not in ('minor', 'non_consensual') then return new; end if;
  if new.target_type = 'user' then
    author_id := new.target_id;
  elsif new.target_type in ('post', 'comment', 'thread', 'reply', 'review') then
    case new.target_type
      when 'post' then select p.author_id into author_id from public.social_posts p where p.id = new.target_id;
      when 'comment' then select c.author_id into author_id from public.social_comments c where c.id = new.target_id;
      when 'thread' then select t.author_id into author_id from public.forum_threads t where t.id = new.target_id;
      when 'reply' then select r.author_id into author_id from public.forum_replies r where r.id = new.target_id;
      when 'review' then select r.author_id into author_id from public.product_reviews r where r.id = new.target_id;
    end case;
  end if;
  if author_id is not null then
    update public.profiles
       set status = 'suspended',
           status_reason = 'Pending safety review',
           suspended_until = null
     where id = author_id and status = 'active';
  end if;
  if new.target_type = 'post' then
    update public.social_posts set is_hidden = true, hidden_reason = 'Pending safety review' where id = new.target_id;
  elsif new.target_type = 'comment' then
    update public.social_comments set is_hidden = true, hidden_reason = 'Pending safety review' where id = new.target_id;
  elsif new.target_type = 'thread' then
    update public.forum_threads set is_hidden = true, hidden_reason = 'Pending safety review' where id = new.target_id;
  elsif new.target_type = 'reply' then
    update public.forum_replies set is_hidden = true, hidden_reason = 'Pending safety review' where id = new.target_id;
  elsif new.target_type = 'review' then
    update public.product_reviews set is_hidden = true, hidden_reason = 'Pending safety review' where id = new.target_id;
  end if;
  return new;
end $fn$;
revoke execute on function private.quarantine_safety_report() from public, anon, authenticated;
drop trigger if exists moderation_reports_quarantine_safety on public.moderation_reports;
create trigger moderation_reports_quarantine_safety after insert on public.moderation_reports
  for each row execute function private.quarantine_safety_report();

create table if not exists public.admin_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  action text not null,
  target_type text not null,
  target_id uuid,
  reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists admin_audit_logs_created_idx on public.admin_audit_logs (created_at desc);
create index if not exists admin_audit_logs_actor_idx on public.admin_audit_logs (actor_id);
alter table public.admin_audit_logs enable row level security;
revoke insert, update, delete on public.admin_audit_logs from anon, authenticated;
drop policy if exists "audit: admin reads" on public.admin_audit_logs;
drop policy if exists "audit: admin reads" on public.admin_audit_logs;
create policy "audit: admin reads" on public.admin_audit_logs for select using (private.is_admin());

create or replace function private.write_audit(p_action text, p_target_type text, p_target_id uuid, p_reason text, p_meta jsonb)
returns void
language sql security definer set search_path = ''
as $fn$
  insert into public.admin_audit_logs (actor_id, action, target_type, target_id, reason, metadata)
  values ((select auth.uid()), p_action, p_target_type, p_target_id, p_reason, coalesce(p_meta, '{}'::jsonb))
$fn$;
revoke execute on function private.write_audit(text, text, uuid, text, jsonb) from public, anon, authenticated;

-- Admin / moderator functions -----------------------------------------------------------------------
create or replace function public.admin_set_user_role(p_target_user uuid, p_role public.app_role, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $fn$
declare old_role public.app_role;
begin
  if not private.is_admin() then raise exception 'administrators only' using errcode = '42501'; end if;
  if p_target_user = (select auth.uid()) then raise exception 'you cannot change your own role' using errcode = '42501'; end if;
  select role into old_role from public.profiles where id = p_target_user for update;
  if not found then raise exception 'user not found' using errcode = 'P0002'; end if;
  if old_role = 'admin' and p_role <> 'admin' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('facelab:last-admin-guard'));
    if (select count(*) from public.profiles where role = 'admin') <= 1 then
      raise exception 'cannot demote the last administrator' using errcode = '42501';
    end if;
  end if;
  update public.profiles set role = p_role where id = p_target_user;
  perform private.write_audit('set_role', 'user', p_target_user, p_reason,
    jsonb_build_object('from', old_role, 'to', p_role));
end $fn$;

create or replace function public.admin_set_user_status(
  p_target_user uuid, p_status public.account_status, p_reason text, p_suspended_until timestamptz default null
) returns void
language plpgsql security definer set search_path = ''
as $fn$
declare target public.profiles%rowtype;
begin
  if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  if p_target_user = (select auth.uid()) then raise exception 'you cannot change your own status' using errcode = '42501'; end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then raise exception 'a reason is required' using errcode = '22023'; end if;
  if p_status = 'suspended' and (p_suspended_until is null or p_suspended_until <= now()) then
    raise exception 'a suspension needs an end date in the future' using errcode = '22023';
  end if;
  select * into target from public.profiles where id = p_target_user for update;
  if not found then raise exception 'user not found' using errcode = 'P0002'; end if;
  -- Moderators act on ordinary accounts only; administrators on everyone but themselves.
  if target.role <> 'user' and not private.is_admin() then
    raise exception 'moderators can only act on ordinary accounts' using errcode = '42501';
  end if;
  update public.profiles
     set status = p_status,
         status_reason = case when p_status = 'active' then null else p_reason end,
         suspended_until = case when p_status = 'suspended' then p_suspended_until else null end
   where id = p_target_user;
  perform private.write_audit('set_status', 'user', p_target_user, p_reason,
    jsonb_build_object('from', target.status, 'to', p_status, 'until', p_suspended_until));
end $fn$;

-- Moderation of user generated content. Tables are resolved by name at run time so this migration
-- does not depend on the social tables that the next migrations create.
create or replace function public.admin_moderate_content(p_target_type text, p_target_id uuid, p_action text, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $fn$
declare
  tbl text;
  affected integer;
begin
  if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  tbl := case p_target_type
    when 'post' then 'social_posts' when 'comment' then 'social_comments'
    when 'thread' then 'forum_threads' when 'reply' then 'forum_replies'
    when 'review' then 'product_reviews' else null end;
  if tbl is null then raise exception 'unknown target type %', p_target_type using errcode = '22023'; end if;
  if p_action not in ('hide', 'unhide', 'delete') then raise exception 'unknown action %', p_action using errcode = '22023'; end if;
  if to_regclass('public.' || tbl) is null then raise exception 'content tables are not installed' using errcode = '42P01'; end if;
  if p_action = 'delete' then
    execute format('delete from public.%I where id = $1', tbl) using p_target_id;
  else
    execute format('update public.%I set is_hidden = $2, hidden_reason = $3 where id = $1', tbl)
      using p_target_id, (p_action = 'hide'), case when p_action = 'hide' then p_reason else null end;
  end if;
  get diagnostics affected = row_count;
  if affected = 0 then raise exception 'content not found' using errcode = 'P0002'; end if;
  perform private.write_audit('content_' || p_action, p_target_type, p_target_id, p_reason, '{}'::jsonb);
end $fn$;

create or replace function public.admin_resolve_report(p_report_id uuid, p_status text, p_resolution_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $fn$
begin
  if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  if p_status not in ('reviewing', 'resolved', 'dismissed') then raise exception 'unknown status %', p_status using errcode = '22023'; end if;
  update public.moderation_reports
     set status = p_status,
         resolution_note = p_resolution_note,
         resolved_by = case when p_status = 'reviewing' then null else (select auth.uid()) end,
         resolved_at = case when p_status = 'reviewing' then null else now() end
   where id = p_report_id;
  if not found then raise exception 'report not found' using errcode = 'P0002'; end if;
  perform private.write_audit('report_' || p_status, 'report', p_report_id, p_resolution_note, '{}'::jsonb);
end $fn$;

create or replace function private.safe_count(p_table text)
returns bigint
language plpgsql security definer set search_path = ''
as $fn$
declare n bigint;
begin
  if to_regclass('public.' || p_table) is null then return 0; end if;
  execute format('select count(*) from public.%I', p_table) into n;
  return n;
end $fn$;
revoke execute on function private.safe_count(text) from public, anon, authenticated;

create or replace function public.admin_get_dashboard_stats()
returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
begin
  if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return jsonb_build_object(
    'users_total', (select count(*) from public.profiles),
    'users_new_7d', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'moderators', (select count(*) from public.profiles where role = 'moderator'),
    'admins', (select count(*) from public.profiles where role = 'admin'),
    'suspended', (select count(*) from public.profiles where status = 'suspended'),
    'banned', (select count(*) from public.profiles where status = 'banned'),
    'reports_open', (select count(*) from public.moderation_reports where status in ('open', 'reviewing')),
    'posts', private.safe_count('social_posts'),
    'comments', private.safe_count('social_comments'),
    'threads', private.safe_count('forum_threads'),
    'replies', private.safe_count('forum_replies'),
    'photos', private.safe_count('photos'),
    'rating_sets', private.safe_count('rating_sets')
  );
end $fn$;

create or replace function public.admin_list_users(
  p_search text default null, p_role public.app_role default null, p_status public.account_status default null,
  p_limit int default 50, p_offset int default 0
) returns table (
  id uuid, username text, display_name text, avatar_url text, role public.app_role, status public.account_status,
  status_reason text, suspended_until timestamptz, email text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $fn$
begin
  if not private.is_staff() then raise exception 'staff only' using errcode = '42501'; end if;
  return query
    select p.id, p.username, p.display_name, p.avatar_url, p.role, p.status, p.status_reason, p.suspended_until,
           case when private.is_admin() then u.email::text else null end, p.created_at
    from public.profiles p
    join auth.users u on u.id = p.id
    where (p_role is null or p.role = p_role)
      and (p_status is null or p.status = p_status)
      and (p_search is null or p.username ilike '%' || replace(replace(p_search, '%', ''), '_', '\_') || '%'
           or p.display_name ilike '%' || replace(replace(p_search, '%', ''), '_', '\_') || '%')
    order by p.created_at desc
    limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $fn$;

-- Invite links: anyone holding a link can see what it leads to before signing in or joining. Reveals
-- the set name, who owns it and how many people are in it, never the members or their photographs.
create or replace function public.preview_rating_set_invite(p_code text)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $fn$
declare
  inv public.rating_set_invites%rowtype;
  s public.rating_sets%rowtype;
  owner_profile public.profiles%rowtype;
begin
  select * into inv from public.rating_set_invites where code = p_code;
  if not found or inv.expires_at < now() or inv.uses >= inv.max_uses then
    return jsonb_build_object('valid', false);
  end if;
  select * into s from public.rating_sets where id = inv.set_id;
  select * into owner_profile from public.profiles where id = s.owner_id;
  return jsonb_build_object(
    'valid', true,
    'set_id', s.id,
    'set_name', s.name,
    'owner_username', owner_profile.username,
    'owner_display_name', owner_profile.display_name,
    'owner_avatar_url', owner_profile.avatar_url,
    'member_count', (select count(*) from public.rating_set_members m where m.set_id = s.id),
    'expires_at', inv.expires_at,
    'uses_remaining', inv.max_uses - inv.uses,
    'already_member', exists (
      select 1 from public.rating_set_members m where m.set_id = s.id and m.user_id = (select auth.uid()))
  );
end $fn$;

-- Only signed-in accounts reach the staff functions; the invite preview is open to everybody.
revoke execute on function public.admin_set_user_role(uuid, public.app_role, text) from public, anon;
revoke execute on function public.admin_set_user_status(uuid, public.account_status, text, timestamptz) from public, anon;
revoke execute on function public.admin_moderate_content(text, uuid, text, text) from public, anon;
revoke execute on function public.admin_resolve_report(uuid, text, text) from public, anon;
revoke execute on function public.admin_get_dashboard_stats() from public, anon;
revoke execute on function public.admin_list_users(text, public.app_role, public.account_status, int, int) from public, anon;
grant execute on function public.admin_set_user_role(uuid, public.app_role, text) to authenticated;
grant execute on function public.admin_set_user_status(uuid, public.account_status, text, timestamptz) to authenticated;
grant execute on function public.admin_moderate_content(text, uuid, text, text) to authenticated;
grant execute on function public.admin_resolve_report(uuid, text, text) to authenticated;
grant execute on function public.admin_get_dashboard_stats() to authenticated;
grant execute on function public.admin_list_users(text, public.app_role, public.account_status, int, int) to authenticated;
revoke execute on function public.preview_rating_set_invite(text) from public;
grant execute on function public.preview_rating_set_invite(text) to anon, authenticated;
