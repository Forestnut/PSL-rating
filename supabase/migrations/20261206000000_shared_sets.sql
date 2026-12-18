-- FaceLab: shared rating sets. Several accounts can vote on the same photographs.
-- Needs 20261205000000_comparisons.sql first. Not applied by itself: run it the same way as the first
-- migration (GitHub integration OR the SQL Editor, never both).
--
-- How it works, in short:
--  * A person creates a set and becomes its owner and first member.
--  * The owner makes an invite code; a friend with an account enters it and becomes a member.
--  * Each member decides, photo by photo, which of their OWN photographs to put in the set. That click is
--    the consent to show that photograph to the members of that set, and only to them.
--  * Members vote on photographs of other people. Every vote belongs to its rater. Members of a set can
--    read the set's votes (needed to rank), nobody outside it can.

create table if not exists public.rating_sets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
create index if not exists rating_sets_owner_idx on public.rating_sets (owner_id);

create table if not exists public.rating_set_members (
  set_id uuid not null references public.rating_sets (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (set_id, user_id)
);
create index if not exists rating_set_members_user_idx on public.rating_set_members (user_id);

-- Helpers read membership with the table owner's rights so that policies do not recurse into each other.
create or replace function public.is_set_member(p_set uuid)
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.rating_set_members m where m.set_id = p_set and m.user_id = (select auth.uid())) $$;

-- The owner is always a member (nobody else can add themselves: see join_rating_set).
create or replace function public.add_set_owner_as_member()
returns trigger language plpgsql security definer set search_path = public
as $$ begin insert into public.rating_set_members (set_id, user_id) values (new.id, new.owner_id); return new; end $$;
drop trigger if exists rating_sets_owner_member on public.rating_sets;
create trigger rating_sets_owner_member after insert on public.rating_sets
  for each row execute function public.add_set_owner_as_member();

create table if not exists public.rating_set_invites (
  code text primary key default replace(gen_random_uuid()::text, '-', ''),
  set_id uuid not null references public.rating_sets (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '7 days',
  max_uses integer not null default 10 check (max_uses between 1 and 50),
  uses integer not null default 0 check (uses >= 0),
  created_at timestamptz not null default now()
);
create index if not exists rating_set_invites_set_idx on public.rating_set_invites (set_id);
create index if not exists rating_set_invites_creator_idx on public.rating_set_invites (created_by);

-- A photograph the owner chose to show inside one set.
create table if not exists public.set_photos (
  set_id uuid not null references public.rating_sets (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  added_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The person shown agreed to be shown to the members of THIS set. A row cannot exist without it.
  consent_to_set boolean not null check (consent_to_set),
  consent_at timestamptz not null default now(),
  primary key (set_id, photo_id)
);
create index if not exists set_photos_photo_idx on public.set_photos (photo_id);
create index if not exists set_photos_added_by_idx on public.set_photos (added_by);

-- Votes can now belong to a set. A vote without a set stays private, exactly as before.
alter table public.comparisons add column if not exists set_id uuid references public.rating_sets (id) on delete cascade;
create index if not exists comparisons_set_idx on public.comparisons (set_id);

alter table public.rating_sets enable row level security;
alter table public.rating_set_members enable row level security;
alter table public.rating_set_invites enable row level security;
alter table public.set_photos enable row level security;

-- Sets and members -----------------------------------------------------------------------------
drop policy if exists "sets: members read" on public.rating_sets;
create policy "sets: members read" on public.rating_sets for select using (public.is_set_member(id));
drop policy if exists "sets: anyone signed in creates" on public.rating_sets;
create policy "sets: anyone signed in creates" on public.rating_sets
  for insert with check (owner_id = (select auth.uid()));
drop policy if exists "sets: owner renames" on public.rating_sets;
create policy "sets: owner renames" on public.rating_sets
  for update using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "sets: owner deletes" on public.rating_sets;
create policy "sets: owner deletes" on public.rating_sets for delete using (owner_id = (select auth.uid()));

drop policy if exists "members: members read" on public.rating_set_members;
create policy "members: members read" on public.rating_set_members for select using (public.is_set_member(set_id));
-- Joining happens only through join_rating_set(); there is no insert policy on purpose.
drop policy if exists "members: leave, or owner removes" on public.rating_set_members;
create policy "members: leave, or owner removes" on public.rating_set_members
  for delete using (
    user_id <> (select s.owner_id from public.rating_sets s where s.id = set_id)
    and (user_id = (select auth.uid()) or exists (select 1 from public.rating_sets s where s.id = set_id and s.owner_id = (select auth.uid())))
  );

-- Whoever leaves (or is removed) takes their photographs out of that set, and their votes there stay
-- as aggregate history of the set but lose nothing else. Photographs go first so nobody keeps showing
-- a face the person no longer agrees to show.
create or replace function public.drop_member_photos()
returns trigger language plpgsql security definer set search_path = public
as $$ begin delete from public.set_photos where set_id = old.set_id and added_by = old.user_id; return old; end $$;
drop trigger if exists rating_set_members_leave on public.rating_set_members;
create trigger rating_set_members_leave after delete on public.rating_set_members
  for each row execute function public.drop_member_photos();

-- Invites: only the owner sees or creates them. Others redeem a code through the function below.
drop policy if exists "invites: owner reads" on public.rating_set_invites;
create policy "invites: owner reads" on public.rating_set_invites
  for select using (exists (select 1 from public.rating_sets s where s.id = set_id and s.owner_id = (select auth.uid())));
drop policy if exists "invites: owner creates" on public.rating_set_invites;
create policy "invites: owner creates" on public.rating_set_invites
  for insert with check (
    created_by = (select auth.uid())
    and exists (select 1 from public.rating_sets s where s.id = set_id and s.owner_id = (select auth.uid()))
  );
drop policy if exists "invites: owner revokes" on public.rating_set_invites;
create policy "invites: owner revokes" on public.rating_set_invites
  for delete using (exists (select 1 from public.rating_sets s where s.id = set_id and s.owner_id = (select auth.uid())));

create or replace function public.join_rating_set(p_code text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  inv public.rating_set_invites%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'sign in first' using errcode = '28000'; end if;
  select * into inv from public.rating_set_invites where code = p_code for update;
  if not found or inv.expires_at < now() or inv.uses >= inv.max_uses then
    raise exception 'invite is invalid or expired' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.rating_set_members where set_id = inv.set_id and user_id = (select auth.uid())) then
    insert into public.rating_set_members (set_id, user_id) values (inv.set_id, (select auth.uid()));
    update public.rating_set_invites set uses = uses + 1 where code = p_code;
  end if;
  return inv.set_id;
end $$;
revoke execute on function public.join_rating_set(text) from public, anon;
grant execute on function public.join_rating_set(text) to authenticated;

-- Photographs in sets ----------------------------------------------------------------------------
drop policy if exists "set photos: members read" on public.set_photos;
create policy "set photos: members read" on public.set_photos for select using (public.is_set_member(set_id));
drop policy if exists "set photos: owner adds own photo" on public.set_photos;
create policy "set photos: owner adds own photo" on public.set_photos
  for insert with check (
    added_by = (select auth.uid())
    and public.is_set_member(set_id)
    and exists (select 1 from public.photos p where p.id = photo_id and p.owner_id = (select auth.uid()))
  );
drop policy if exists "set photos: owner or set owner removes" on public.set_photos;
create policy "set photos: owner or set owner removes" on public.set_photos
  for delete using (
    added_by = (select auth.uid())
    or exists (select 1 from public.rating_sets s where s.id = set_id and s.owner_id = (select auth.uid()))
  );

-- The photo row and file become readable to fellow members, but only while it sits in a shared set.
create or replace function public.photo_visible_in_my_sets(p_photo uuid)
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.set_photos sp where sp.photo_id = p_photo and public.is_set_member(sp.set_id)) $$;

create or replace function public.path_visible_in_my_sets(p_path text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.photos p
    where p.storage_path = p_path and public.photo_visible_in_my_sets(p.id)
  )
$$;

drop policy if exists "photos: fellow set members read" on public.photos;
create policy "photos: fellow set members read" on public.photos
  for select using (public.photo_visible_in_my_sets(id));
drop policy if exists "photos bucket: fellow set members read" on storage.objects;
create policy "photos bucket: fellow set members read" on storage.objects
  for select using (bucket_id = 'photos' and public.path_visible_in_my_sets(name));

-- Votes ------------------------------------------------------------------------------------------
-- The private (no set) insert rule from the first migration is kept, but now says "no set" explicitly.
drop policy if exists "comparisons: rater adds" on public.comparisons;
drop policy if exists "comparisons: rater adds privately" on public.comparisons;
create policy "comparisons: rater adds privately" on public.comparisons
  for insert with check (
    set_id is null
    and rater_id = (select auth.uid())
    and exists (select 1 from public.photos p where p.id = winner_id and p.owner_id = (select auth.uid()))
    and exists (select 1 from public.photos p where p.id = loser_id and p.owner_id = (select auth.uid()))
  );
-- In a set a rater votes only between two photographs of the set, and never on their own face.
drop policy if exists "comparisons: rater adds in a set" on public.comparisons;
create policy "comparisons: rater adds in a set" on public.comparisons
  for insert with check (
    set_id is not null
    and rater_id = (select auth.uid())
    and public.is_set_member(set_id)
    and (select count(*) from public.set_photos sp where sp.set_id = comparisons.set_id and sp.photo_id in (winner_id, loser_id)) = 2
    and not exists (select 1 from public.photos p where p.id in (winner_id, loser_id) and p.owner_id = (select auth.uid()))
  );
-- The first migration let a rater read every vote they cast. Policies are OR-ed, so that would let a
-- former member keep reading a set's votes: limit it to private votes.
drop policy if exists "comparisons: rater reads" on public.comparisons;
drop policy if exists "comparisons: rater reads private votes" on public.comparisons;
create policy "comparisons: rater reads private votes" on public.comparisons
  for select using (rater_id = (select auth.uid()) and set_id is null);
drop policy if exists "comparisons: members read their set's votes" on public.comparisons;
create policy "comparisons: members read their set's votes" on public.comparisons
  for select using (set_id is not null and public.is_set_member(set_id));

-- Hardening: trigger functions are never meant to be called directly. Policy helpers stay callable by
-- anon/authenticated because RLS policies evaluate them with the caller's rights (they return false
-- when nobody is signed in), but PUBLIC no longer gets them implicitly.
revoke execute on function public.drop_member_photos() from public, anon, authenticated;
revoke execute on function public.add_set_owner_as_member() from public, anon, authenticated;
revoke execute on function public.is_set_member(uuid) from public;
revoke execute on function public.photo_visible_in_my_sets(uuid) from public;
revoke execute on function public.path_visible_in_my_sets(text) from public;
grant execute on function public.is_set_member(uuid) to anon, authenticated;
grant execute on function public.photo_visible_in_my_sets(uuid) to anon, authenticated;
grant execute on function public.path_visible_in_my_sets(text) to anon, authenticated;
