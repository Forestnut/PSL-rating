-- Social platform RLS checks: ordinary publishing, ownership and account status enforcement.
create schema tests;
grant usage on schema tests to authenticated;
create function tests.uid(n int) returns uuid language sql as $$
  select ('20000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function tests.as_user(n int) returns void language plpgsql as $$
begin perform set_config('request.uid', tests.uid(n)::text, false); set role authenticated; end $$;
create function tests.as_owner() returns void language plpgsql as $$ begin reset role; end $$;
create function tests.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
create function tests.changed(q text) returns bigint language plpgsql as $$
declare n bigint; begin execute q; get diagnostics n = row_count; return n; end $$;
create function tests.eq(label text, actual anyelement, expected anyelement) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: got %, wanted %', label, actual, expected; end if;
  raise notice 'ok   %', label;
end $$;
grant execute on all functions in schema tests to authenticated;

insert into auth.users (id) select tests.uid(i) from generate_series(1, 3) i;
update public.profiles set age_confirmed_18_plus = true where id in (tests.uid(1), tests.uid(2));
select tests.as_user(1);
insert into public.social_posts (body) values ('A community post');
select tests.eq('active member can publish', (select count(*) from public.social_posts), 1::bigint);
insert into public.social_likes (post_id) select id from public.social_posts;
select tests.as_owner();
select tests.eq('like counter follows likes', (select like_count from public.social_posts limit 1), 1);
update public.profiles set status = 'banned' where id = tests.uid(2);
update public.social_posts set is_hidden = true where author_id = tests.uid(1);

select tests.as_user(2);
select tests.eq('banned member cannot publish', tests.refused(
  $q$insert into public.social_posts (body) values ('Blocked')$q$), true);
select tests.eq('bookmarks cannot be read across accounts',
  (select count(*) from public.social_bookmarks), 0::bigint);
select tests.as_user(3);
select tests.eq('hidden posts are excluded from public reads',
  (select count(*) from public.social_posts), 0::bigint);
select tests.eq('unconfirmed account cannot publish', tests.refused(
  $q$insert into public.social_posts (body) values ('Must confirm age first')$q$), true);
update public.profiles set age_confirmed_18_plus = true where id = tests.uid(3);
insert into public.social_posts (body) values ('Age-confirmed post');
select tests.eq('cannot edit another member post', tests.changed(
  $q$update public.social_posts set body = 'edited' where author_id = tests.uid(1)$q$), 0::bigint);
select tests.as_owner();
