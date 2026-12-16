-- Close privilege escalation and open-signup access.
-- 1. Users could UPDATE their own profile row, including `role` → self-promote to admin.
-- 2. Anyone with the public anon key could signUp and read all data as 'sales'.
-- New signups now get role 'pending' (no data access) until an admin activates them.

drop policy if exists "profiles_update_self" on public.profiles;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check check (role in ('admin', 'sales', 'pending'));
alter table public.profiles alter column role set default 'pending';

-- Active staff = admin or sales. security definer avoids RLS recursion on profiles.
create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('admin', 'sales')
  );
$$;

revoke all on function public.is_staff() from public;
grant execute on function public.is_staff() to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    case
      when (select count(*)::int from public.profiles) = 0 then 'admin'
      else 'pending'
    end
  );
  return new;
end;
$$;

-- Pending users may only read their own profile (so the app can show "awaiting activation").
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_staff_or_self"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_staff());

drop policy if exists "maps_select_authenticated" on public.maps;
create policy "maps_select_staff"
  on public.maps for select
  to authenticated
  using (public.is_staff());

drop policy if exists "plot_state_select_authenticated" on public.plot_state;
create policy "plot_state_select_staff"
  on public.plot_state for select
  to authenticated
  using (public.is_staff());

drop policy if exists "sales_log_select_authenticated" on public.sales_log;
create policy "sales_log_select_staff"
  on public.sales_log for select
  to authenticated
  using (public.is_staff());

notify pgrst, 'reload schema';
