-- Hydrex app, migration 4: private photo storage and the six trucks
-- NOTE: the two path helper functions were moved to the private schema in
-- migration 5.

-- Private bucket. Photos are compressed on the phone first, so 5 MB is generous.
-- Files are saved as <job sheet id>/<photo id>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('job-photos', 'job-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create or replace function public.owns_sheet_path(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.owns_sheet(((storage.foldername(p_name))[1])::uuid)
    else false
  end;
$$;

create or replace function public.owns_draft_sheet_path(p_name text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then public.owns_draft_sheet(((storage.foldername(p_name))[1])::uuid)
    else false
  end;
$$;

revoke execute on function public.owns_sheet_path(text), public.owns_draft_sheet_path(text)
  from public, anon;
grant execute on function public.owns_sheet_path(text), public.owns_draft_sheet_path(text)
  to authenticated;

create policy job_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'job-photos' and (public.is_office() or public.owns_sheet_path(name)));
create policy job_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'job-photos' and (public.is_office() or public.owns_sheet_path(name)));
create policy job_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'job-photos' and public.is_office())
  with check (bucket_id = 'job-photos' and public.is_office());
create policy job_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'job-photos' and (public.is_office() or public.owns_draft_sheet_path(name)));

-- The six trucks
insert into public.trucks (name, sort_order) values
  ('HDX001', 1), ('HDX002', 2), ('HDX003', 3),
  ('HDX004', 4), ('HDX005', 5), ('HYDREX', 6);
