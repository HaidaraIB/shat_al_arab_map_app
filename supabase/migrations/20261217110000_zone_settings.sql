-- Category templates, reservation default and collection rate were kept in each admin's
-- browser (localStorage), so admins saw different settings. Move them to the database.
--   zone_settings         admin-only: internal prices, templates, collection rate
--   zone_public_settings  staff-readable: category list + default plan images per category

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin');
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

create table if not exists public.zone_settings (
  map_id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.zone_settings enable row level security;

drop policy if exists "zone_settings_admin_all" on public.zone_settings;
create policy "zone_settings_admin_all"
  on public.zone_settings for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create table if not exists public.zone_public_settings (
  map_id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.zone_public_settings enable row level security;

drop policy if exists "zone_public_settings_select_staff" on public.zone_public_settings;
create policy "zone_public_settings_select_staff"
  on public.zone_public_settings for select
  to authenticated
  using (public.is_staff());

drop policy if exists "zone_public_settings_write_admin" on public.zone_public_settings;
create policy "zone_public_settings_write_admin"
  on public.zone_public_settings for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

grant select, insert, update, delete on public.zone_settings to authenticated;
grant select, insert, update, delete on public.zone_public_settings to authenticated;

create or replace function public.touch_zone_settings()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists zone_settings_touch on public.zone_settings;
create trigger zone_settings_touch before insert or update on public.zone_settings
  for each row execute function public.touch_zone_settings();

drop trigger if exists zone_public_settings_touch on public.zone_public_settings;
create trigger zone_public_settings_touch before insert or update on public.zone_public_settings
  for each row execute function public.touch_zone_settings();

-- Admin-managed zones: display label + order live on the existing maps rows.
alter table public.maps
  add column if not exists label text,
  add column if not exists sort_order integer not null default 0;

update public.maps set label = 'الزون الأول', sort_order = 0 where id = 'default' and label is null;
update public.maps set label = 'الزون الثالث', sort_order = 1 where id = 'zone3' and label is null;

notify pgrst, 'reload schema';
