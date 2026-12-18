-- Row level security of shared rating sets: who can see and do what.
create schema tests;
grant usage on schema tests to authenticated;

create function tests.as_user(n int) returns void language plpgsql as $$
begin
  perform set_config('request.uid', ('0000000' || n || '-0000-0000-0000-000000000000'), false);
  set role authenticated;
end $$;
create function tests.as_admin() returns void language plpgsql as $$ begin reset role; end $$;
create function tests.uid(n int) returns uuid language sql as $$ select ('0000000' || n || '-0000-0000-0000-000000000000')::uuid $$;
-- Runs a statement as the current role; true when Postgres refused it.
create function tests.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
create function tests.count(q text) returns bigint language plpgsql as $$
declare n bigint; begin execute 'select count(*) from (' || q || ') s' into n; return n; end $$;
create function tests.rows_changed(q text) returns bigint language plpgsql as $$
declare n bigint; begin execute q; get diagnostics n = row_count; return n; end $$;
create function tests.eq(label text, actual anyelement, expected anyelement) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: got %, wanted %', label, actual, expected; end if;
  raise notice 'ok   %', label;
end $$;
grant execute on all functions in schema tests to authenticated;

insert into auth.users (id) select tests.uid(i) from generate_series(1, 3) i;
update public.profiles set age_confirmed_18_plus = true;
-- u1 owns the set, u2 is the friend, u3 is a stranger. Photos: u1 has two, u2 one, u3 one.
insert into public.photos (id, owner_id, storage_path, sex, consent_given) values
  ('a0000000-0000-0000-0000-000000000001', tests.uid(1), tests.uid(1) || '/a.jpg', 'male', true),
  ('a0000000-0000-0000-0000-000000000002', tests.uid(1), tests.uid(1) || '/b.jpg', 'male', true),
  ('b0000000-0000-0000-0000-000000000001', tests.uid(2), tests.uid(2) || '/c.jpg', 'male', true),
  ('c0000000-0000-0000-0000-000000000001', tests.uid(3), tests.uid(3) || '/d.jpg', 'male', true);
insert into storage.objects (bucket_id, name) select 'photos', storage_path from public.photos;

-- u1 creates a set and is made a member automatically --------------------------------------------
select tests.as_user(1);
insert into public.rating_sets (id, name) values ('55555555-5555-5555-5555-555555555555', 'Znajomi');
select tests.eq('owner is a member of own set', tests.count('select 1 from public.rating_set_members'), 1::bigint);
select tests.eq('blank set name refused', tests.refused($q$insert into public.rating_sets (name) values ('   ')$q$), true);

-- strangers see nothing, and cannot add themselves ------------------------------------------------
select tests.as_user(2);
select tests.eq('non-member cannot see the set', tests.count('select 1 from public.rating_sets'), 0::bigint);
select tests.eq('cannot insert self as member',
  tests.refused($q$insert into public.rating_set_members (set_id, user_id) values ('55555555-5555-5555-5555-555555555555', tests.uid(2))$q$), true);
select tests.eq('bad invite code refused', tests.refused($q$select public.join_rating_set('nope')$q$), true);

-- invites -----------------------------------------------------------------------------------------
select tests.as_user(1);
insert into public.rating_set_invites (set_id, code) values ('55555555-5555-5555-5555-555555555555', 'good-code');
insert into public.rating_set_invites (set_id, code, max_uses) values ('55555555-5555-5555-5555-555555555555', 'one-use', 1);
insert into public.rating_set_invites (set_id, code, expires_at) values ('55555555-5555-5555-5555-555555555555', 'old-code', now() - interval '1 minute');
select tests.as_user(3);
select tests.eq('non-owner cannot read invites', tests.count('select 1 from public.rating_set_invites'), 0::bigint);
select tests.eq('non-owner cannot create invites',
  tests.refused($q$insert into public.rating_set_invites (set_id) values ('55555555-5555-5555-5555-555555555555')$q$), true);
select tests.eq('expired invite refused', tests.refused($q$select public.join_rating_set('old-code')$q$), true);
select tests.as_user(2);
select public.join_rating_set('good-code');
select public.join_rating_set('good-code');
select tests.as_admin();
select tests.eq('rejoining does not burn a use', (select uses from public.rating_set_invites where code = 'good-code'), 1);
select tests.as_user(2);
select tests.eq('member sees the set', tests.count('select 1 from public.rating_sets'), 1::bigint);
select tests.eq('member sees both members', tests.count('select 1 from public.rating_set_members'), 2::bigint);
select tests.as_user(3);
select public.join_rating_set('one-use');
select tests.as_admin();
select tests.eq('u3 joined with the one-use code', (select count(*) from public.rating_set_members where user_id = tests.uid(3)), 1::bigint);
-- u3 is a member now; remove them so they act as a stranger in the rest of the test.
delete from public.rating_set_members where user_id = tests.uid(3);
select tests.eq('removed member is gone', (select count(*) from public.rating_set_members), 2::bigint);

-- photographs: sharing is an explicit act by the owner of the photo -------------------------------
select tests.as_user(2);
select tests.eq('friend cannot see u1 photo before it is shared', tests.count('select 1 from public.photos where owner_id = tests.uid(1)'), 0::bigint);
select tests.as_user(1);
select tests.eq('cannot share without consent',
  tests.refused($q$insert into public.set_photos (set_id, photo_id, consent_to_set) values ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', false)$q$), true);
select tests.eq('cannot share someone else''s photo',
  tests.refused($q$insert into public.set_photos (set_id, photo_id, consent_to_set) values ('55555555-5555-5555-5555-555555555555', 'b0000000-0000-0000-0000-000000000001', true)$q$), true);
insert into public.set_photos (set_id, photo_id, consent_to_set) values
  ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', true),
  ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000002', true);
select tests.as_user(3);
select tests.eq('stranger sees no shared photo row', tests.count('select 1 from public.photos where owner_id = tests.uid(1)'), 0::bigint);
select tests.eq('stranger sees no shared file', tests.count($q$select 1 from storage.objects where bucket_id = 'photos' and name like tests.uid(1) || '/%'$q$), 0::bigint);
select tests.eq('stranger cannot share into the set',
  tests.refused($q$insert into public.set_photos (set_id, photo_id, consent_to_set) values ('55555555-5555-5555-5555-555555555555', 'c0000000-0000-0000-0000-000000000001', true)$q$), true);
select tests.as_user(2);
select tests.eq('friend sees both shared photos', tests.count('select 1 from public.photos where owner_id = tests.uid(1)'), 2::bigint);
select tests.eq('friend can read both shared files', tests.count($q$select 1 from storage.objects where bucket_id = 'photos' and name like tests.uid(1) || '/%'$q$), 2::bigint);
select tests.eq('friend cannot see the stranger''s photo', tests.count('select 1 from public.photos where owner_id = tests.uid(3)'), 0::bigint);
insert into public.set_photos (set_id, photo_id, consent_to_set) values ('55555555-5555-5555-5555-555555555555', 'b0000000-0000-0000-0000-000000000001', true);

-- votes -------------------------------------------------------------------------------------------
select tests.eq('friend votes between two shared photos',
  tests.refused($q$insert into public.comparisons (set_id, winner_id, loser_id) values ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002')$q$), false);
select tests.eq('nobody votes on their own face',
  tests.refused($q$insert into public.comparisons (set_id, winner_id, loser_id) values ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001')$q$), true);
select tests.eq('no vote on a photo outside the set',
  tests.refused($q$insert into public.comparisons (set_id, winner_id, loser_id) values ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001')$q$), true);
select tests.eq('no private vote on someone else''s photos',
  tests.refused($q$insert into public.comparisons (winner_id, loser_id) values ('a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002')$q$), true);
select tests.eq('cannot vote as somebody else',
  tests.refused($q$insert into public.comparisons (rater_id, set_id, winner_id, loser_id) values (tests.uid(1), '55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002')$q$), true);
select tests.as_user(1);
select tests.eq('owner sees the friend''s vote', tests.count('select 1 from public.comparisons where set_id is not null'), 1::bigint);
select tests.as_user(3);
select tests.eq('stranger sees no votes', tests.count('select 1 from public.comparisons'), 0::bigint);
select tests.eq('stranger cannot vote in the set',
  tests.refused($q$insert into public.comparisons (set_id, winner_id, loser_id) values ('55555555-5555-5555-5555-555555555555', 'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000002')$q$), true);

-- leaving, removing, deleting -----------------------------------------------------------------------
select tests.as_user(2);
select tests.eq('friend cannot delete the set', tests.rows_changed('delete from public.rating_sets'), 0::bigint);
select tests.eq('friend cannot remove the owner', tests.rows_changed($q$delete from public.rating_set_members where user_id = tests.uid(1)$q$), 0::bigint);
select tests.eq('friend leaves', tests.rows_changed($q$delete from public.rating_set_members where user_id = tests.uid(2)$q$), 1::bigint);
select tests.as_admin();
select tests.eq('leaving takes the friend''s photo out of the set',
  (select count(*) from public.set_photos where added_by = tests.uid(2)), 0::bigint);
select tests.as_user(2);
select tests.eq('ex-member no longer sees the owner''s photos', tests.count('select 1 from public.photos where owner_id = tests.uid(1)'), 0::bigint);
select tests.eq('ex-member cannot read the set votes they cast', tests.count('select 1 from public.comparisons'), 0::bigint);
select tests.as_user(1);
select tests.eq('owner cannot leave their own set', tests.rows_changed($q$delete from public.rating_set_members where user_id = tests.uid(1)$q$), 0::bigint);
select tests.eq('owner deletes the set', tests.rows_changed('delete from public.rating_sets'), 1::bigint);
select tests.as_admin();
select tests.eq('deleting the set removes its votes', (select count(*) from public.comparisons where set_id is not null), 0::bigint);
select tests.eq('photos themselves stay with their owners', (select count(*) from public.photos), 4::bigint);
