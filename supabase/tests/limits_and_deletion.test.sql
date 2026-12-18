-- Per-account limits and account deletion.
create schema tests;
grant usage on schema tests to authenticated, anon;
create function tests.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('request.uid', ('0000000' || n || '-0000-0000-0000-000000000000'), false);
  set role authenticated;
end $$;
create function tests.as_admin() returns void language plpgsql as $$ begin reset role; end $$;
create function tests.uid(n int) returns uuid language sql as $$ select ('0000000' || n || '-0000-0000-0000-000000000000')::uuid $$;
create function tests.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
create function tests.count(q text) returns bigint language plpgsql as $$
declare n bigint; begin execute 'select count(*) from (' || q || ') s' into n; return n; end $$;
create function tests.eq(label text, actual anyelement, expected anyelement) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: got %, wanted %', label, actual, expected; end if;
  raise notice 'ok   %', label;
end $$;
grant execute on all functions in schema tests to authenticated, anon;

insert into auth.users (id) select tests.uid(i) from generate_series(1, 2) i;
update public.profiles set age_confirmed_18_plus = true;

-- photo limit: 60 allowed, the 61st refused, and another account is unaffected -----------------------
select tests.as_user(1);
insert into public.photos (owner_id, storage_path, sex, consent_given)
  select tests.uid(1), tests.uid(1) || '/p' || i || '.jpg', 'male', true from generate_series(1, 60) i;
select tests.eq('60 photos allowed', tests.count('select 1 from public.photos'), 60::bigint);
select tests.eq('61st photo refused', tests.refused(
  format($q$insert into public.photos (owner_id, storage_path, sex, consent_given) values (%L, %L, 'male', true)$q$,
    tests.uid(1), tests.uid(1) || '/extra.jpg')), true);
select tests.as_user(2);
select tests.eq('other account can still add', tests.refused(
  format($q$insert into public.photos (owner_id, storage_path, sex, consent_given) values (%L, %L, 'male', true)$q$,
    tests.uid(2), tests.uid(2) || '/a.jpg')), false);

-- comparison limit ---------------------------------------------------------------------------------
select tests.as_admin();
insert into public.photos (id, owner_id, storage_path, sex, consent_given) values
  ('a0000000-0000-0000-0000-000000000001', tests.uid(2), tests.uid(2) || '/x.jpg', 'male', true),
  ('a0000000-0000-0000-0000-000000000002', tests.uid(2), tests.uid(2) || '/y.jpg', 'male', true);
insert into public.comparisons (rater_id, winner_id, loser_id)
  select tests.uid(2), 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002'
  from generate_series(1, 5000);
select tests.as_user(2);
select tests.eq('5001st vote refused', tests.refused(
  $q$insert into public.comparisons (winner_id, loser_id)
     values ('a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002')$q$), true);
delete from public.comparisons where rater_id = tests.uid(2);
select tests.eq('votes can be deleted, then added again', tests.refused(
  $q$insert into public.comparisons (winner_id, loser_id)
     values ('a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002')$q$), false);

-- account deletion: only the caller's own account goes -----------------------------------------------
select tests.as_user(2);
select public.delete_my_account();
select tests.as_admin();
select tests.eq('own account deleted', tests.count(format('select 1 from auth.users where id = %L', tests.uid(2))), 0::bigint);
select tests.eq('own photos gone with it', tests.count(format('select 1 from public.photos where owner_id = %L', tests.uid(2))), 0::bigint);
select tests.eq('own votes gone with it', tests.count(format('select 1 from public.comparisons where rater_id = %L', tests.uid(2))), 0::bigint);
select tests.eq('other account untouched', tests.count(format('select 1 from auth.users where id = %L', tests.uid(1))), 1::bigint);
select tests.eq('other photos untouched', tests.count(format('select 1 from public.photos where owner_id = %L', tests.uid(1))), 60::bigint);
select tests.as_user(1);
select tests.eq('no way to name another account', pg_get_function_arguments('public.delete_my_account'::regproc), '');
select tests.as_admin();
-- anonymous callers are refused
set role anon;
select tests.eq('anon cannot delete', tests.refused('select public.delete_my_account()'), true);
reset role;

-- leave no helpers behind: the next test file creates its own
delete from auth.users;
drop schema tests cascade;
