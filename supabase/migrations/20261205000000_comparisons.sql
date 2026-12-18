-- FaceLab: photographs people agreed to share and pairwise "who looks better" choices.
-- Everything is private to its owner by default (row level security). Run once in the Supabase
-- SQL Editor, or let the GitHub integration apply it. Use only ONE of the two (see docs/cloud-setup.md).

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- Path inside the private `photos` bucket; the first folder is always the owner's id.
  storage_path text not null unique,
  sex text not null check (sex in ('male', 'female')),
  -- The person shown agreed to this use. A row cannot exist without it.
  consent_given boolean not null check (consent_given),
  consent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (split_part(storage_path, '/', 1) = owner_id::text)
);

create table if not exists public.comparisons (
  id uuid primary key default gen_random_uuid(),
  rater_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  winner_id uuid not null references public.photos (id) on delete cascade,
  loser_id uuid not null references public.photos (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (winner_id <> loser_id)
);

create index if not exists comparisons_rater_idx on public.comparisons (rater_id);
create index if not exists comparisons_winner_idx on public.comparisons (winner_id);
create index if not exists comparisons_loser_idx on public.comparisons (loser_id);
create index if not exists photos_owner_idx on public.photos (owner_id);

alter table public.photos enable row level security;
alter table public.comparisons enable row level security;

drop policy if exists "photos: owner reads" on public.photos;
create policy "photos: owner reads" on public.photos for select using (owner_id = (select auth.uid()));
drop policy if exists "photos: owner adds" on public.photos;
create policy "photos: owner adds" on public.photos for insert with check (owner_id = (select auth.uid()));
drop policy if exists "photos: owner deletes" on public.photos;
create policy "photos: owner deletes" on public.photos for delete using (owner_id = (select auth.uid()));

-- A rater may only compare photographs they can see (their own, for now) and only record their own choices.
drop policy if exists "comparisons: rater reads" on public.comparisons;
create policy "comparisons: rater reads" on public.comparisons for select using (rater_id = (select auth.uid()));
drop policy if exists "comparisons: rater adds" on public.comparisons;
create policy "comparisons: rater adds" on public.comparisons
  for insert with check (
    rater_id = (select auth.uid())
    and exists (select 1 from public.photos p where p.id = winner_id and p.owner_id = (select auth.uid()))
    and exists (select 1 from public.photos p where p.id = loser_id and p.owner_id = (select auth.uid()))
  );
drop policy if exists "comparisons: rater deletes" on public.comparisons;
create policy "comparisons: rater deletes" on public.comparisons for delete using (rater_id = (select auth.uid()));

-- Private bucket; each person can only touch the folder named after their own id.
-- If a `photos` bucket already exists it is forced to private: a public bucket bypasses the policies below.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "photos bucket: owner reads" on storage.objects;
create policy "photos bucket: owner reads" on storage.objects
  for select using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "photos bucket: owner uploads" on storage.objects;
create policy "photos bucket: owner uploads" on storage.objects
  for insert with check (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "photos bucket: owner deletes" on storage.objects;
create policy "photos bucket: owner deletes" on storage.objects
  for delete using (bucket_id = 'photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
