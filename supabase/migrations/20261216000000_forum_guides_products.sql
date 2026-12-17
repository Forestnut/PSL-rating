-- FaceLab social layer, part 2: forum, curated guides and the product catalogue. Idempotent.

-- Forum ---------------------------------------------------------------------------------------------
create table if not exists public.forum_threads (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 3 and 140),
  body text not null check (char_length(btrim(body)) between 1 and 5000),
  category text not null default 'general' check (category in ('general', 'skincare', 'grooming', 'fitness', 'style', 'mindset', 'feedback')),
  tags text[] not null default '{}' check (cardinality(tags) <= 6),
  is_solved boolean not null default false,
  solution_reply_id uuid,
  is_locked boolean not null default false,
  is_pinned boolean not null default false,
  is_hidden boolean not null default false,
  hidden_reason text,
  reply_count integer not null default 0 check (reply_count >= 0),
  vote_score integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists forum_threads_recent_idx on public.forum_threads (is_pinned desc, created_at desc) where not is_hidden;
create index if not exists forum_threads_author_idx on public.forum_threads (author_id);
create index if not exists forum_threads_category_idx on public.forum_threads (category, created_at desc) where not is_hidden;

create table if not exists public.forum_replies (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.forum_threads (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 3000),
  is_hidden boolean not null default false,
  hidden_reason text,
  vote_score integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists forum_replies_thread_idx on public.forum_replies (thread_id, created_at);
create index if not exists forum_replies_author_idx on public.forum_replies (author_id);

-- The accepted answer must be a reply of that very thread (added after both tables exist).
do $$ begin
  alter table public.forum_threads
    add constraint forum_threads_solution_fkey foreign key (solution_reply_id)
    references public.forum_replies (id) on delete set null;
exception when duplicate_object then null; end $$;
create index if not exists forum_threads_solution_idx on public.forum_threads (solution_reply_id) where solution_reply_id is not null;

create table if not exists public.forum_votes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('thread', 'reply')),
  target_id uuid not null,
  value smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  primary key (user_id, target_type, target_id)
);
create index if not exists forum_votes_target_idx on public.forum_votes (target_type, target_id);

create or replace function private.apply_forum_vote()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
declare
  delta integer;
  t text;
  i uuid;
begin
  if tg_op = 'DELETE' then t := old.target_type; i := old.target_id; delta := -old.value;
  elsif tg_op = 'INSERT' then t := new.target_type; i := new.target_id; delta := new.value;
  else t := new.target_type; i := new.target_id; delta := new.value - old.value; end if;
  if t = 'thread' then
    update public.forum_threads set vote_score = vote_score + delta where id = i;
  else
    update public.forum_replies set vote_score = vote_score + delta where id = i;
  end if;
  return null;
end $fn$;
revoke execute on function private.apply_forum_vote() from public, anon, authenticated;
drop trigger if exists forum_votes_score on public.forum_votes;
create trigger forum_votes_score after insert or update of value or delete on public.forum_votes
  for each row execute function private.apply_forum_vote();

create or replace function private.bump_thread_reply_count()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if tg_op = 'INSERT' then
    update public.forum_threads set reply_count = reply_count + 1 where id = new.thread_id;
  else
    update public.forum_threads set reply_count = greatest(reply_count - 1, 0) where id = old.thread_id;
  end if;
  return null;
end $fn$;
revoke execute on function private.bump_thread_reply_count() from public, anon, authenticated;
drop trigger if exists forum_replies_count on public.forum_replies;
create trigger forum_replies_count after insert or delete on public.forum_replies
  for each row execute function private.bump_thread_reply_count();

create or replace function private.enforce_forum_quota()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
begin
  if tg_table_name = 'forum_threads' then
    if (select count(*) from public.forum_threads where author_id = new.author_id and created_at > now() - interval '24 hours') >= 10 then
      raise exception 'Daily limit reached: you can start up to 10 threads a day.' using errcode = 'check_violation';
    end if;
  else
    if (select count(*) from public.forum_replies where author_id = new.author_id and created_at > now() - interval '24 hours') >= 100 then
      raise exception 'Daily limit reached: you can write up to 100 replies a day.' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $fn$;
revoke execute on function private.enforce_forum_quota() from public, anon, authenticated;
drop trigger if exists forum_threads_quota on public.forum_threads;
create trigger forum_threads_quota before insert on public.forum_threads
  for each row execute function private.enforce_forum_quota();
drop trigger if exists forum_replies_quota on public.forum_replies;
create trigger forum_replies_quota before insert on public.forum_replies
  for each row execute function private.enforce_forum_quota();

drop trigger if exists forum_threads_touch on public.forum_threads;
create trigger forum_threads_touch before update on public.forum_threads
  for each row execute function private.touch_updated_at();

-- Only the thread's author (or staff) marks a reply of that thread as the solution.
create or replace function public.mark_forum_solution(p_thread_id uuid, p_reply_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $fn$
declare t public.forum_threads%rowtype;
begin
  if (select auth.uid()) is null then raise exception 'sign in first' using errcode = '28000'; end if;
  select * into t from public.forum_threads where id = p_thread_id for update;
  if not found then raise exception 'thread not found' using errcode = 'P0002'; end if;
  if t.author_id <> (select auth.uid()) and not private.is_staff() then
    raise exception 'only the author of the thread can mark a solution' using errcode = '42501';
  end if;
  if p_reply_id is null then
    update public.forum_threads set is_solved = false, solution_reply_id = null where id = p_thread_id;
    return;
  end if;
  if not exists (select 1 from public.forum_replies r where r.id = p_reply_id and r.thread_id = p_thread_id and not r.is_hidden) then
    raise exception 'that reply does not belong to this thread' using errcode = '22023';
  end if;
  update public.forum_threads set is_solved = true, solution_reply_id = p_reply_id where id = p_thread_id;
end $fn$;
revoke execute on function public.mark_forum_solution(uuid, uuid) from public, anon;
grant execute on function public.mark_forum_solution(uuid, uuid) to authenticated;

alter table public.forum_threads enable row level security;
alter table public.forum_replies enable row level security;
alter table public.forum_votes enable row level security;

revoke insert, update on public.forum_threads from anon, authenticated;
grant select on public.forum_threads to anon, authenticated;
grant insert (author_id, title, body, category, tags) on public.forum_threads to authenticated;
grant update (title, body, tags) on public.forum_threads to authenticated;
revoke insert, update on public.forum_replies from anon, authenticated;
grant select on public.forum_replies to anon, authenticated;
grant insert (thread_id, author_id, body) on public.forum_replies to authenticated;
grant update (body) on public.forum_replies to authenticated;
revoke update on public.forum_votes from anon, authenticated;
-- Staff (not just the owner) pin and lock threads: through the table, with their own privileges.
grant update (is_pinned, is_locked) on public.forum_threads to authenticated;

drop policy if exists "threads: visible unless hidden" on public.forum_threads;
create policy "threads: visible unless hidden" on public.forum_threads
  for select using (not is_hidden or author_id = (select auth.uid()) or private.is_staff());
drop policy if exists "threads: active member starts" on public.forum_threads;
create policy "threads: active member starts" on public.forum_threads
  for insert with check (author_id = (select auth.uid()) and private.is_active());
drop policy if exists "threads: author edits" on public.forum_threads;
create policy "threads: author edits" on public.forum_threads
  for update using (author_id = (select auth.uid()) and private.is_active() and not is_locked)
  with check (author_id = (select auth.uid()) and not is_pinned and not is_locked);
drop policy if exists "threads: staff pins and locks" on public.forum_threads;
create policy "threads: staff pins and locks" on public.forum_threads
  for update using (private.is_staff()) with check (private.is_staff());
drop policy if exists "threads: author or staff deletes" on public.forum_threads;
create policy "threads: author or staff deletes" on public.forum_threads
  for delete using (author_id = (select auth.uid()) or private.is_staff());

drop policy if exists "replies: visible unless hidden" on public.forum_replies;
create policy "replies: visible unless hidden" on public.forum_replies
  for select using (not is_hidden or author_id = (select auth.uid()) or private.is_staff());
drop policy if exists "replies: active member answers" on public.forum_replies;
create policy "replies: active member answers" on public.forum_replies
  for insert with check (
    author_id = (select auth.uid()) and private.is_active()
    and exists (select 1 from public.forum_threads t where t.id = thread_id and not t.is_locked and not t.is_hidden)
  );
drop policy if exists "replies: author edits" on public.forum_replies;
create policy "replies: author edits" on public.forum_replies
  for update using (author_id = (select auth.uid()) and private.is_active())
  with check (author_id = (select auth.uid()));
drop policy if exists "replies: author or staff deletes" on public.forum_replies;
create policy "replies: author or staff deletes" on public.forum_replies
  for delete using (author_id = (select auth.uid()) or private.is_staff());

drop policy if exists "votes: readable" on public.forum_votes;
create policy "votes: readable" on public.forum_votes for select using (user_id = (select auth.uid()));
drop policy if exists "votes: own" on public.forum_votes;
create policy "votes: own" on public.forum_votes
  for insert with check (user_id = (select auth.uid()) and private.is_active());
drop policy if exists "votes: change own" on public.forum_votes;
drop policy if exists "votes: remove own" on public.forum_votes;
create policy "votes: remove own" on public.forum_votes for delete using (user_id = (select auth.uid()));

-- Curated guides --------------------------------------------------------------------------------------
create table if not exists public.curated_guides (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  title text not null check (char_length(title) between 3 and 140),
  summary text not null check (char_length(summary) <= 400),
  body text not null,
  category text not null check (category in ('basics', 'skincare', 'grooming', 'fitness', 'style', 'mindset', 'photography')),
  difficulty text not null default 'beginner' check (difficulty in ('beginner', 'intermediate', 'advanced')),
  read_minutes integer not null default 3 check (read_minutes between 1 and 60),
  locale text not null default 'en',
  is_published boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);
create index if not exists curated_guides_listing_idx on public.curated_guides (category, sort_order) where is_published;

create table if not exists public.user_guide_progress (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  guide_id uuid not null references public.curated_guides (id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (user_id, guide_id)
);
create index if not exists user_guide_progress_guide_idx on public.user_guide_progress (guide_id);

-- Product catalogue and reviews -----------------------------------------------------------------------
create table if not exists public.curated_products (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,80}$'),
  name text not null check (char_length(name) between 2 and 140),
  brand text,
  category text not null check (category in ('cleanser', 'moisturizer', 'sunscreen', 'treatment', 'grooming', 'haircare', 'dental', 'tools')),
  description text not null check (char_length(description) <= 1000),
  what_to_look_for text,
  info_url text check (info_url is null or info_url ~ '^https://'),
  is_published boolean not null default true,
  sort_order integer not null default 100,
  created_at timestamptz not null default now()
);
create index if not exists curated_products_listing_idx on public.curated_products (category, sort_order) where is_published;

create table if not exists public.product_reviews (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.curated_products (id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  body text not null default '' check (char_length(body) <= 1500),
  is_hidden boolean not null default false,
  hidden_reason text,
  created_at timestamptz not null default now(),
  unique (product_id, author_id)
);
create index if not exists product_reviews_author_idx on public.product_reviews (author_id);

alter table public.curated_guides enable row level security;
alter table public.user_guide_progress enable row level security;
alter table public.curated_products enable row level security;
alter table public.product_reviews enable row level security;

revoke insert, update on public.curated_guides, public.curated_products from anon, authenticated;
grant select on public.curated_guides, public.curated_products to anon, authenticated;
revoke insert, update on public.product_reviews from anon, authenticated;
grant select on public.product_reviews to anon, authenticated;
grant insert (product_id, author_id, rating, body) on public.product_reviews to authenticated;
grant update (rating, body) on public.product_reviews to authenticated;
revoke update on public.user_guide_progress from anon, authenticated;

drop policy if exists "guides: published readable" on public.curated_guides;
create policy "guides: published readable" on public.curated_guides
  for select using (is_published or private.is_admin());
-- Admins edit the catalogue through the dashboard or SQL; the service role is never needed in the browser.
drop policy if exists "guides: admin writes" on public.curated_guides;
create policy "guides: admin writes" on public.curated_guides
  for all using (private.is_admin()) with check (private.is_admin());
grant insert, update, delete on public.curated_guides to authenticated;

drop policy if exists "products: published readable" on public.curated_products;
create policy "products: published readable" on public.curated_products
  for select using (is_published or private.is_admin());
drop policy if exists "products: admin writes" on public.curated_products;
create policy "products: admin writes" on public.curated_products
  for all using (private.is_admin()) with check (private.is_admin());
grant insert, update, delete on public.curated_products to authenticated;

drop policy if exists "progress: owner reads" on public.user_guide_progress;
create policy "progress: owner reads" on public.user_guide_progress for select using (user_id = (select auth.uid()));
drop policy if exists "progress: owner marks" on public.user_guide_progress;
create policy "progress: owner marks" on public.user_guide_progress for insert with check (user_id = (select auth.uid()));
drop policy if exists "progress: owner unmarks" on public.user_guide_progress;
create policy "progress: owner unmarks" on public.user_guide_progress for delete using (user_id = (select auth.uid()));

drop policy if exists "reviews: visible unless hidden" on public.product_reviews;
create policy "reviews: visible unless hidden" on public.product_reviews
  for select using (not is_hidden or author_id = (select auth.uid()) or private.is_staff());
drop policy if exists "reviews: active member reviews" on public.product_reviews;
create policy "reviews: active member reviews" on public.product_reviews
  for insert with check (author_id = (select auth.uid()) and private.is_active());
drop policy if exists "reviews: author edits" on public.product_reviews;
create policy "reviews: author edits" on public.product_reviews
  for update using (author_id = (select auth.uid()) and private.is_active())
  with check (author_id = (select auth.uid()));
drop policy if exists "reviews: author or staff deletes" on public.product_reviews;
create policy "reviews: author or staff deletes" on public.product_reviews
  for delete using (author_id = (select auth.uid()) or private.is_staff());
