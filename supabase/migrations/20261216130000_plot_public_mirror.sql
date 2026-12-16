-- Sales reps could read internal price, customer names, notes and employee holds from
-- plot_state / sales_log (hidden only in the UI). RLS is row-level, so sales now read a
-- trigger-maintained mirror with only safe columns; plot_state and sales_log become admin-only.

create table if not exists public.plot_public (
  map_id text not null,
  plot_id text not null,
  -- employee_reserved is shown to sales as sold
  status text not null check (status in ('available', 'reserved', 'sold')),
  employee_price numeric,
  updated_at timestamptz not null default now(),
  primary key (map_id, plot_id)
);

alter table public.plot_public enable row level security;

-- Read-only for active staff; rows are written only by the trigger below.
drop policy if exists "plot_public_select_staff" on public.plot_public;
create policy "plot_public_select_staff"
  on public.plot_public for select
  to authenticated
  using (public.is_staff());

revoke insert, update, delete on public.plot_public from authenticated, anon;
grant select on public.plot_public to authenticated;

create or replace function public.sync_plot_public()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.plot_public where map_id = old.map_id and plot_id = old.plot_id;
    return old;
  end if;

  insert into public.plot_public (map_id, plot_id, status, employee_price, updated_at)
  values (
    new.map_id,
    new.plot_id,
    case when new.status = 'employee_reserved' then 'sold' else new.status end,
    new.employee_price,
    now()
  )
  on conflict (map_id, plot_id) do update
    set status = excluded.status,
        employee_price = excluded.employee_price,
        updated_at = excluded.updated_at;
  return new;
end;
$$;

drop trigger if exists plot_state_sync_public on public.plot_state;
create trigger plot_state_sync_public
  after insert or update or delete on public.plot_state
  for each row execute function public.sync_plot_public();

-- Backfill from current state.
insert into public.plot_public (map_id, plot_id, status, employee_price, updated_at)
select
  map_id,
  plot_id,
  case when status = 'employee_reserved' then 'sold' else status end,
  employee_price,
  now()
from public.plot_state
on conflict (map_id, plot_id) do update
  set status = excluded.status,
      employee_price = excluded.employee_price,
      updated_at = excluded.updated_at;

drop policy if exists "plot_state_select_staff" on public.plot_state;
drop policy if exists "plot_state_select_authenticated" on public.plot_state;
create policy "plot_state_select_admin"
  on public.plot_state for select
  to authenticated
  using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

drop policy if exists "sales_log_select_staff" on public.sales_log;
drop policy if exists "sales_log_select_authenticated" on public.sales_log;
create policy "sales_log_select_admin"
  on public.sales_log for select
  to authenticated
  using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

do $$
begin
  alter publication supabase_realtime add table public.plot_public;
exception
  when duplicate_object then null;
end;
$$;

notify pgrst, 'reload schema';
