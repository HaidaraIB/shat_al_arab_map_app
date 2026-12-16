-- Initial reservations (حجز مبدئي) had a reserved_until but nothing ever released them.
-- Release expired ones every 5 minutes; existing triggers write the 'released' audit row
-- and refresh plot_public, so clients update over realtime.

create extension if not exists pg_cron with schema extensions;

create or replace function public.release_expired_reservations()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.plot_state
  set status = 'available',
      customer_name = null,
      note = null,
      reserved_at = null,
      reserved_until = null
  where status = 'reserved'
    and reserved_until is not null
    and reserved_until < now();
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Cron-only; default privileges in this schema grant execute to authenticated.
revoke all on function public.release_expired_reservations() from public, anon, authenticated;

select cron.schedule(
  'release-expired-reservations',
  '*/5 * * * *',
  $$select public.release_expired_reservations()$$
);
