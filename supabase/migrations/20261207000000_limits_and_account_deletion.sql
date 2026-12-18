-- FaceLab: keeps the free Supabase plan from filling up, and lets a person delete their own account.
-- Run once (SQL Editor, or the GitHub integration; only ONE of the two, see docs/cloud-setup.md).

-- 1. Limits per account, enforced here and not only in the app. The numbers are in one place each.
create or replace function public.enforce_photo_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.photos where owner_id = new.owner_id) >= 60 then
    raise exception 'Photo limit reached: you can keep up to 60 photographs. Delete some to add more.'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists photos_limit on public.photos;
create trigger photos_limit before insert on public.photos
  for each row execute function public.enforce_photo_limit();

create or replace function public.enforce_comparison_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.comparisons where rater_id = new.rater_id) >= 5000 then
    raise exception 'Vote limit reached: you can keep up to 5000 votes. Use "Delete my votes" to start fresh.'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists comparisons_limit on public.comparisons;
create trigger comparisons_limit before insert on public.comparisons
  for each row execute function public.enforce_comparison_limit();

-- 2. Files: the app sends about 150 kB pictures and 30 kB previews, so 1 MB is generous.
update storage.buckets set file_size_limit = 1048576 where id = 'photos';

-- 3. A person deletes their own account. The app first removes their files through the Storage API
-- (Supabase refuses to delete storage rows from SQL), then calls this. Photos and votes follow by cascade.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  delete from auth.users where id = (select auth.uid());
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Hardening: limit triggers are never called directly.
revoke execute on function public.enforce_photo_limit() from public, anon, authenticated;
revoke execute on function public.enforce_comparison_limit() from public, anon, authenticated;
