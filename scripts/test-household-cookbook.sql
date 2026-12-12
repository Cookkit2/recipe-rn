-- Standalone disposable PostgreSQL database only. The transaction rolls back.
\set ON_ERROR_STOP on
begin;
create role authenticated nologin;
create role anon nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid stable language sql as
$$ select current_setting('request.jwt.claim.sub')::uuid $$;
grant usage on schema auth to authenticated;
create table public.households(id uuid primary key);
create table public.household_members(user_id uuid, household_id uuid);
create table public.feature_flags(key text primary key,enabled boolean);
grant select on public.household_members to authenticated;
insert into public.households values('11111111-1111-4111-8111-111111111111');
insert into auth.users select ('00000000-0000-4000-8000-00000000000'||i)::uuid from generate_series(1,3) i;
insert into public.household_members select u.id,h.id from auth.users u cross join public.households h where u.id::text not like '%3';
insert into public.feature_flags values('ai_meal_plan',false);
\ir ../supabase/migrations/202612120001_household_cookbook.sql
do $$ begin
  if (select count(*) from public.feature_flags where key in
      ('home_tabs','home_cook_tonight','on_device_ai','annual_default','long_trial','harder_paywall','ai_meal_plan')
      and enabled is false) <> 7 then
    raise exception 'unsafe rollout defaults or existing feature flag changed';
  end if;
  if (select enabled from public.feature_flags where key='onboarding_aha') is not true then
    raise exception 'missing first-cook default';
  end if;
end $$;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';
insert into household_recipes(household_id,author_id,source_key,snapshot)
values('11111111-1111-4111-8111-111111111111',auth.uid(),'test','{"version":1,"title":"Soup","ingredients":[],"instructions":[]}');
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000002';
do $$ begin
  delete from household_recipes;
  if (select count(*) from household_recipes)<>1 then raise exception 'member read or delete policy failed'; end if;
  begin
    insert into household_recipes(household_id,author_id,source_key,snapshot) select household_id,author_id,'spoof',snapshot from household_recipes;
    raise exception 'spoofed author allowed';
  exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000003';
do $$ begin
  if exists(select from household_recipes) then raise exception 'outsider read'; end if;
  begin
    insert into household_recipes(household_id,author_id,source_key,snapshot)
    values('11111111-1111-4111-8111-111111111111',auth.uid(),'test','{"version":1,"title":"Soup","ingredients":[],"instructions":[]}');
    raise exception 'outsider write';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
delete from household_members where user_id::text like '%2';
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000002';
do $$ begin if exists(select from household_recipes) then raise exception 'revoked read'; end if; end $$;
reset role;
insert into household_members select u.id,h.id from auth.users u cross join households h where u.id::text like '%2';
set local role authenticated;
do $$ begin if not exists(select from household_recipes) then raise exception 'rejoin failed'; end if; end $$;
set local request.jwt.claim.sub='00000000-0000-4000-8000-000000000001';
delete from household_recipes;
do $$ begin if exists(select from household_recipes) then raise exception 'unpublish failed'; end if; end $$;
rollback;
