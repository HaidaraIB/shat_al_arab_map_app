-- Admin-managed unit plan images. Public bucket: plan drawings are shown to every
-- staff member and are not sensitive; only admins can upload / replace / delete.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'unit-plans',
  'unit-plans',
  true,
  10485760,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']
)
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "unit_plans_admin_insert" on storage.objects;
create policy "unit_plans_admin_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'unit-plans' and public.is_admin());

drop policy if exists "unit_plans_admin_update" on storage.objects;
create policy "unit_plans_admin_update"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'unit-plans' and public.is_admin())
  with check (bucket_id = 'unit-plans' and public.is_admin());

drop policy if exists "unit_plans_admin_delete" on storage.objects;
create policy "unit_plans_admin_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'unit-plans' and public.is_admin());

-- Listing the library in the admin image picker.
drop policy if exists "unit_plans_admin_select" on storage.objects;
create policy "unit_plans_admin_select"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'unit-plans' and public.is_admin());
