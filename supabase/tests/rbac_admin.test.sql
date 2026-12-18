-- RBAC and privacy regression checks for profiles, reports and admin RPCs.
create schema tests;
grant usage on schema tests to authenticated;
create function tests.uid(n int) returns uuid language sql as $$
  select ('10000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function tests.as_user(n int) returns void language plpgsql as $$
begin perform set_config('request.uid', tests.uid(n)::text, false); set role authenticated; end $$;
create function tests.as_owner() returns void language plpgsql as $$ begin reset role; end $$;
create function tests.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
create function tests.eq(label text, actual anyelement, expected anyelement) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: got %, wanted %', label, actual, expected; end if;
  raise notice 'ok   %', label;
end $$;
grant execute on all functions in schema tests to authenticated;

insert into auth.users (id) select tests.uid(i) from generate_series(1, 4) i;
select tests.as_owner();
update public.profiles set age_confirmed_18_plus = true where id in (tests.uid(1), tests.uid(2), tests.uid(3));
update public.profiles set role = 'admin' where id in (tests.uid(1), tests.uid(2));
update public.profiles set status = 'banned', status_reason = 'test' where id = tests.uid(4);

select tests.as_user(3);
select tests.eq('users cannot grant themselves admin', tests.refused(
  $q$update public.profiles set role = 'admin' where id = tests.uid(3)$q$), true);
select tests.eq('users cannot call admin role RPC', tests.refused(
  $q$select public.admin_set_user_role(tests.uid(3), 'admin', 'no')$q$), true);
select tests.eq('banned accounts cannot file reports', tests.refused(
  $q$insert into public.moderation_reports (target_type, target_id, reason) values ('user', tests.uid(3), 'spam')$q$), true);

select tests.as_user(1);
select tests.eq('admin RPC cannot self-change role', tests.refused(
  $q$select public.admin_set_user_role(tests.uid(1), 'user', 'self')$q$), true);
select public.admin_set_user_role(tests.uid(3), 'moderator', 'promotion test');
select tests.as_owner();
select tests.eq('admin role change is recorded',
  (select count(*) from public.admin_audit_logs where action = 'set_role' and target_id = tests.uid(3)), 1::bigint);
select tests.eq('audit log cannot be changed by authenticated users',
  not has_table_privilege('authenticated', 'public.admin_audit_logs', 'UPDATE'), true);

-- A safety report on a user suspends the account until staff review.
select tests.as_user(1);
insert into public.moderation_reports (reporter_id, target_type, target_id, reason)
values (tests.uid(1), 'user', tests.uid(3), 'minor');
select tests.as_owner();
select tests.eq('suspected minor account is quarantined',
  (select status from public.profiles where id = tests.uid(3)), 'suspended'::public.account_status);

select tests.as_user(2);
select tests.eq('administrator cannot self-demote', tests.refused(
  $q$select public.admin_set_user_role(tests.uid(2), 'user', 'self')$q$), true);
select public.admin_set_user_role(tests.uid(1), 'moderator', 'leave one administrator');
select tests.as_owner();
select tests.eq('at least one administrator remains',
  (select count(*) from public.profiles where role = 'admin'), 1::bigint);
