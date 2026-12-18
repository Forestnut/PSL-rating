-- FaceLab social layer, part 1: feed posts, reels, comments, likes, bookmarks, follows and the two
-- storage buckets (avatars, social-media). Idempotent. Everything stays inside the free Supabase tier:
-- small file limits and per-account quotas are enforced by the database, not only by the app.

-- Storage buckets -----------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', true, 307200, array['image/jpeg', 'image/png', 'image/webp']),
  ('social-media', 'social-media', true, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Anyone can read these public buckets; you can only write inside the folder named after your own id.
drop policy if exists "avatars: public read" on storage.objects;
create policy "avatars: public read" on storage.objects for select using (bucket_id = 'avatars');
drop policy if exists "avatars: owner uploads" on storage.objects;
create policy "avatars: owner uploads" on storage.objects
  for insert with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text and private.is_active());
drop policy if exists "avatars: owner deletes" on storage.objects;
create policy "avatars: owner deletes" on storage.objects
  for delete using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_staff()));

drop policy if exists "social media: public read" on storage.objects;
create policy "social media: public read" on storage.objects for select using (bucket_id = 'social-media');
drop policy if exists "social media: owner uploads" on storage.objects;
create policy "social media: owner uploads" on storage.objects
  for insert with check (bucket_id = 'social-media' and (storage.foldername(name))[1] = (select auth.uid())::text and private.is_active());
drop policy if exists "social media: owner deletes" on storage.objects;
create policy "social media: owner deletes" on storage.objects
  for delete using (bucket_id = 'social-media' and ((storage.foldername(name))[1] = (select auth.uid())::text or private.is_staff()));

-- Posts and reels -----------------------------------------------------------------------------------
create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind text not null default 'post' check (kind in ('post', 'reel')),
  body text not null default '' check (char_length(body) <= 2000),
  -- Path inside the public `social-media` bucket; the first folder is the author's id.
  media_path text check (media_path is null or split_part(media_path, '/', 1) = author_id::text),
  media_type text check (media_type is null or media_type in ('image', 'video')),
  hashtags text[] not null default '{}' check (cardinality(hashtags) <= 10),
  like_count integer not null default 0 check (like_count >= 0),
  comment_count integer not null default 0 check (comment_count >= 0),
  is_hidden boolean not null default false,
  hidden_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- A reel is a video; a post needs text or a picture.
  check (kind <> 'reel' or (media_path is not null and media_type = 'video')),
  check (kind <> 'post' or char_length(btrim(body)) > 0 or media_path is not null),
  check ((media_path is null) = (media_type is null))
);
create index if not exists social_posts_feed_idx on public.social_posts (created_at desc) where not is_hidden;
create index if not exists social_posts_author_idx on public.social_posts (author_id, created_at desc);
create index if not exists social_posts_kind_idx on public.social_posts (kind, created_at desc) where not is_hidden;
create index if not exists social_posts_hashtags_idx on public.social_posts using gin (hashtags);

create table if not exists public.social_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.social_posts (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  parent_id uuid references public.social_comments (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  is_hidden boolean not null default false,
  hidden_reason text,
  created_at timestamptz not null default now()
);
create index if not exists social_comments_post_idx on public.social_comments (post_id, created_at);
create index if not exists social_comments_author_idx on public.social_comments (author_id);
create index if not exists social_comments_parent_idx on public.social_comments (parent_id) where parent_id is not null;

create table if not exists public.social_likes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  post_id uuid not null references public.social_posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists social_likes_post_idx on public.social_likes (post_id);

create table if not exists public.social_bookmarks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  post_id uuid not null references public.social_posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index if not exists social_bookmarks_post_idx on public.social_bookmarks (post_id);

create table if not exists public.user_follows (
  follower_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  followee_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists user_follows_followee_idx on public.user_follows (followee_id);

-- Counters and quotas, kept honest by the database ---------------------------------------------------
create or replace function private.bump_post_like_count()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if tg_op = 'INSERT' then
    update public.social_posts set like_count = like_count + 1 where id = new.post_id;
  else
    update public.social_posts set like_count = greatest(like_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end $fn$;
revoke execute on function private.bump_post_like_count() from public, anon, authenticated;
drop trigger if exists social_likes_count on public.social_likes;
create trigger social_likes_count after insert or delete on public.social_likes
  for each row execute function private.bump_post_like_count();

create or replace function private.bump_post_comment_count()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if tg_op = 'INSERT' then
    update public.social_posts set comment_count = comment_count + 1 where id = new.post_id;
  else
    update public.social_posts set comment_count = greatest(comment_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end $fn$;
revoke execute on function private.bump_post_comment_count() from public, anon, authenticated;
drop trigger if exists social_comments_count on public.social_comments;
create trigger social_comments_count after insert or delete on public.social_comments
  for each row execute function private.bump_post_comment_count();

create or replace function private.enforce_post_quota()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if (select count(*) from public.social_posts where author_id = new.author_id and created_at > now() - interval '24 hours') >= 20 then
    raise exception 'Daily limit reached: you can publish up to 20 posts a day.' using errcode = 'check_violation';
  end if;
  if (select count(*) from public.social_posts where author_id = new.author_id) >= 500 then
    raise exception 'Post limit reached: you can keep up to 500 posts. Delete some to add more.' using errcode = 'check_violation';
  end if;
  return new;
end $fn$;
revoke execute on function private.enforce_post_quota() from public, anon, authenticated;
drop trigger if exists social_posts_quota on public.social_posts;
create trigger social_posts_quota before insert on public.social_posts
  for each row execute function private.enforce_post_quota();

create or replace function private.enforce_comment_quota()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if (select count(*) from public.social_comments where author_id = new.author_id and created_at > now() - interval '24 hours') >= 100 then
    raise exception 'Daily limit reached: you can write up to 100 comments a day.' using errcode = 'check_violation';
  end if;
  return new;
end $fn$;
revoke execute on function private.enforce_comment_quota() from public, anon, authenticated;
drop trigger if exists social_comments_quota on public.social_comments;
create trigger social_comments_quota before insert on public.social_comments
  for each row execute function private.enforce_comment_quota();

create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $fn$ begin new.updated_at := now(); return new; end $fn$;
drop trigger if exists social_posts_touch on public.social_posts;
create trigger social_posts_touch before update on public.social_posts
  for each row execute function private.touch_updated_at();

-- Row level security --------------------------------------------------------------------------------
alter table public.social_posts enable row level security;
alter table public.social_comments enable row level security;
alter table public.social_likes enable row level security;
alter table public.social_bookmarks enable row level security;
alter table public.user_follows enable row level security;

-- Counters and moderation flags are never written by the client: only the listed columns are granted.
revoke insert, update on public.social_posts from anon, authenticated;
grant select on public.social_posts to anon, authenticated;
grant insert (author_id, kind, body, media_path, media_type, hashtags) on public.social_posts to authenticated;
grant update (body, hashtags) on public.social_posts to authenticated;
revoke insert, update on public.social_comments from anon, authenticated;
grant select on public.social_comments to anon, authenticated;
grant insert (post_id, author_id, parent_id, body) on public.social_comments to authenticated;
grant update (body) on public.social_comments to authenticated;
revoke update on public.social_likes, public.social_bookmarks, public.user_follows from anon, authenticated;

drop policy if exists "posts: visible to all unless hidden" on public.social_posts;
create policy "posts: visible to all unless hidden" on public.social_posts
  for select using (not is_hidden or author_id = (select auth.uid()) or private.is_staff());
drop policy if exists "posts: active member publishes" on public.social_posts;
create policy "posts: active member publishes" on public.social_posts
  for insert with check (author_id = (select auth.uid()) and private.is_active());
drop policy if exists "posts: author edits" on public.social_posts;
create policy "posts: author edits" on public.social_posts
  for update using (author_id = (select auth.uid()) and private.is_active())
  with check (author_id = (select auth.uid()));
drop policy if exists "posts: author or staff deletes" on public.social_posts;
create policy "posts: author or staff deletes" on public.social_posts
  for delete using (author_id = (select auth.uid()) or private.is_staff());

drop policy if exists "comments: visible unless hidden" on public.social_comments;
create policy "comments: visible unless hidden" on public.social_comments
  for select using (not is_hidden or author_id = (select auth.uid()) or private.is_staff());
drop policy if exists "comments: active member writes" on public.social_comments;
create policy "comments: active member writes" on public.social_comments
  for insert with check (
    author_id = (select auth.uid()) and private.is_active()
    and exists (select 1 from public.social_posts p where p.id = post_id and not p.is_hidden)
  );
drop policy if exists "comments: author edits" on public.social_comments;
create policy "comments: author edits" on public.social_comments
  for update using (author_id = (select auth.uid()) and private.is_active())
  with check (author_id = (select auth.uid()));
drop policy if exists "comments: author or staff deletes" on public.social_comments;
create policy "comments: author or staff deletes" on public.social_comments
  for delete using (author_id = (select auth.uid()) or private.is_staff());

drop policy if exists "likes: readable" on public.social_likes;
create policy "likes: readable" on public.social_likes for select using (true);
drop policy if exists "likes: own" on public.social_likes;
create policy "likes: own" on public.social_likes
  for insert with check (user_id = (select auth.uid()) and private.is_active());
drop policy if exists "likes: remove own" on public.social_likes;
create policy "likes: remove own" on public.social_likes for delete using (user_id = (select auth.uid()));

drop policy if exists "bookmarks: owner reads" on public.social_bookmarks;
create policy "bookmarks: owner reads" on public.social_bookmarks for select using (user_id = (select auth.uid()));
drop policy if exists "bookmarks: owner adds" on public.social_bookmarks;
create policy "bookmarks: owner adds" on public.social_bookmarks for insert with check (user_id = (select auth.uid()));
drop policy if exists "bookmarks: owner removes" on public.social_bookmarks;
create policy "bookmarks: owner removes" on public.social_bookmarks for delete using (user_id = (select auth.uid()));

drop policy if exists "follows: readable" on public.user_follows;
create policy "follows: readable" on public.user_follows for select using (true);
drop policy if exists "follows: follow as yourself" on public.user_follows;
create policy "follows: follow as yourself" on public.user_follows
  for insert with check (follower_id = (select auth.uid()) and private.is_active());
drop policy if exists "follows: unfollow" on public.user_follows;
create policy "follows: unfollow" on public.user_follows for delete using (follower_id = (select auth.uid()));
