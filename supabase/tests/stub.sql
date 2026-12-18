-- A stand-in for the parts of Supabase the migrations touch (auth.users, auth.uid(), storage), so the
-- migrations and their row level security can be tested on a plain local Postgres.
create schema auth;
create table auth.users (
  id uuid primary key,
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(n text) returns text[] language sql as $$ select string_to_array(n, '/') $$;
create role anon nologin;
create role authenticated nologin;
grant usage on schema public, auth, storage to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
-- Supabase grants table access to these roles by default; row level security is what restricts it.
alter default privileges in schema public grant all on tables to authenticated;
alter default privileges in schema public grant execute on functions to public;
grant select, insert, delete on storage.objects to authenticated;
