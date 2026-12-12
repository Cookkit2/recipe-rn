-- Household snapshots are private. This table is separate from public recipe links.
create table public.household_recipes (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  source_key text not null check (length(source_key) between 1 and 128),
  snapshot jsonb not null check (
    jsonb_typeof(snapshot)='object' and snapshot ?& array['version','title','ingredients','instructions']
    and snapshot->'version'='1'::jsonb and jsonb_typeof(snapshot->'title')='string'
    and length(trim(snapshot->>'title')) between 1 and 300
    and jsonb_typeof(snapshot->'ingredients')='array'
    and jsonb_typeof(snapshot->'instructions')='array'
    and octet_length(snapshot::text)<=160000
  ),
  created_at timestamptz not null default now(),
  unique (household_id,author_id,source_key)
);
alter table public.household_recipes enable row level security;
revoke all on public.household_recipes from public,anon,authenticated;
grant select,delete on public.household_recipes to authenticated;
grant insert(household_id,author_id,source_key,snapshot) on public.household_recipes to authenticated;

create policy cookbook_members on public.household_recipes for select to authenticated
  using (exists (select 1 from public.household_members m where m.household_id=household_recipes.household_id and m.user_id=auth.uid()));
create policy cookbook_publish on public.household_recipes for insert to authenticated
  with check (author_id=auth.uid() and exists (select 1 from public.household_members m where m.household_id=household_recipes.household_id and m.user_id=auth.uid()));
create policy cookbook_unpublish on public.household_recipes for delete to authenticated
  using (author_id=auth.uid() and exists (select 1 from public.household_members m where m.household_id=household_recipes.household_id and m.user_id=auth.uid()));

insert into public.feature_flags(key,enabled) values
 ('ai_meal_plan',true),('onboarding_aha',true),('home_cook_tonight',false),('on_device_ai',false),
 ('home_tabs',false),('annual_default',false),('long_trial',false),('harder_paywall',false)
on conflict (key) do nothing;
