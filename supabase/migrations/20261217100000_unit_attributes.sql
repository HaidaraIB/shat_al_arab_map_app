-- Each unit owns its attributes (area, category, type, plan images) instead of inheriting
-- them from its A/B/C category at render time. NULL means "not overridden":
--   category  NULL → derived from block (classification / title letter), as before
--   unit_type NULL → auto corner detection from the block grid, as before
--   images    NULL → category default images (zone_public_settings), then static files
--   area      backfilled from the published design so nothing changes visually.

alter table public.plot_state
  add column if not exists area numeric,
  add column if not exists category text,
  add column if not exists unit_type text,
  add column if not exists images text[];

alter table public.plot_state drop constraint if exists plot_state_unit_type_check;
alter table public.plot_state
  add constraint plot_state_unit_type_check check (unit_type is null or unit_type in ('ركن', 'عادي'));

-- Backfill area from the design document (what the UI shows today). Runs before the new
-- audit trigger below, so it does not flood sales_log.
update public.plot_state ps
set area = (p.value -> 'meta' ->> 'area')::numeric
from public.maps m,
     jsonb_array_elements(coalesce(m.data -> 'plots', '[]'::jsonb)) p
where m.id = ps.map_id
  and p.value ->> 'id' = ps.plot_id
  and ps.area is null
  and (p.value -> 'meta' ->> 'area') ~ '^[0-9]+(\.[0-9]+)?$';

-- Sales read the mirror: these attributes are not sensitive (no internal price / customer).
alter table public.plot_public
  add column if not exists area numeric,
  add column if not exists category text,
  add column if not exists unit_type text,
  add column if not exists images text[];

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

  insert into public.plot_public (map_id, plot_id, status, employee_price, area, category, unit_type, images, updated_at)
  values (
    new.map_id,
    new.plot_id,
    case when new.status = 'employee_reserved' then 'sold' else new.status end,
    new.employee_price,
    new.area,
    new.category,
    new.unit_type,
    new.images,
    now()
  )
  on conflict (map_id, plot_id) do update
    set status = excluded.status,
        employee_price = excluded.employee_price,
        area = excluded.area,
        category = excluded.category,
        unit_type = excluded.unit_type,
        images = excluded.images,
        updated_at = excluded.updated_at;
  return new;
end;
$$;

update public.plot_public pp
set area = ps.area, category = ps.category, unit_type = ps.unit_type, images = ps.images
from public.plot_state ps
where ps.map_id = pp.map_id and ps.plot_id = pp.plot_id;

-- Audit: also record employee-price and attribute edits (with a field diff).
alter table public.sales_log add column if not exists details jsonb;

alter table public.sales_log drop constraint if exists sales_log_action_check;
alter table public.sales_log
  add constraint sales_log_action_check
  check (action in (
    'reserved', 'sold', 'released', 'price_changed', 'employee_reserved',
    'employee_price_changed', 'details_changed'
  ));

create or replace function public.log_plot_state_activity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  act text;
  diff jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    if new.status in ('reserved', 'sold', 'employee_reserved') then
      act := case
        when new.status = 'sold' then 'sold'
        when new.status = 'employee_reserved' then 'employee_reserved'
        else 'reserved'
      end;
      insert into public.sales_log (map_id, plot_id, actor_id, action, from_status, to_status, customer_name, price)
      values (new.map_id, new.plot_id, auth.uid(), act, null, new.status, new.customer_name, new.price);
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if old.status is distinct from new.status then
      act := case
        when new.status = 'sold' then 'sold'
        when new.status = 'reserved' then 'reserved'
        when new.status = 'employee_reserved' then 'employee_reserved'
        else 'released'
      end;
      insert into public.sales_log (map_id, plot_id, actor_id, action, from_status, to_status, customer_name, price)
      values (new.map_id, new.plot_id, auth.uid(), act, old.status, new.status, new.customer_name, new.price);
    end if;
    if old.price is distinct from new.price then
      insert into public.sales_log (map_id, plot_id, actor_id, action, from_status, to_status, customer_name, price, details)
      values (new.map_id, new.plot_id, auth.uid(), 'price_changed', old.status, new.status, new.customer_name, new.price,
              jsonb_build_object('price', jsonb_build_array(old.price, new.price)));
    end if;
    if old.employee_price is distinct from new.employee_price then
      insert into public.sales_log (map_id, plot_id, actor_id, action, from_status, to_status, customer_name, price, details)
      values (new.map_id, new.plot_id, auth.uid(), 'employee_price_changed', old.status, new.status, new.customer_name,
              new.employee_price,
              jsonb_build_object('employee_price', jsonb_build_array(old.employee_price, new.employee_price)));
    end if;
    if old.area is distinct from new.area then
      diff := diff || jsonb_build_object('area', jsonb_build_array(old.area, new.area));
    end if;
    if old.category is distinct from new.category then
      diff := diff || jsonb_build_object('category', jsonb_build_array(old.category, new.category));
    end if;
    if old.unit_type is distinct from new.unit_type then
      diff := diff || jsonb_build_object('unit_type', jsonb_build_array(old.unit_type, new.unit_type));
    end if;
    if old.images is distinct from new.images then
      diff := diff || jsonb_build_object('images', jsonb_build_array(to_jsonb(old.images), to_jsonb(new.images)));
    end if;
    -- Booking edits without a status change (customer / note / extended hold).
    if old.status = new.status and old.customer_name is distinct from new.customer_name then
      diff := diff || jsonb_build_object('customer_name', jsonb_build_array(old.customer_name, new.customer_name));
    end if;
    if old.status = new.status and old.note is distinct from new.note then
      diff := diff || jsonb_build_object('note', jsonb_build_array(old.note, new.note));
    end if;
    if old.status = new.status and old.reserved_until is distinct from new.reserved_until then
      diff := diff || jsonb_build_object('reserved_until', jsonb_build_array(old.reserved_until, new.reserved_until));
    end if;
    if diff <> '{}'::jsonb then
      insert into public.sales_log (map_id, plot_id, actor_id, action, from_status, to_status, customer_name, price, details)
      values (new.map_id, new.plot_id, auth.uid(), 'details_changed', old.status, new.status, new.customer_name, new.price, diff);
    end if;
    return new;
  end if;

  return new;
end;
$$;

notify pgrst, 'reload schema';
