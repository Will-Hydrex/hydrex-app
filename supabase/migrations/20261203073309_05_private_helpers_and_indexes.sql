-- Hydrex app, migration 5: move security helper functions out of the public API
-- schema, and add the missing foreign key indexes.
-- Policies refer to functions by id, so they keep working after the move.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.is_active_user() set schema private;
alter function public.is_office() set schema private;
alter function public.owns_booking(uuid) set schema private;
alter function public.has_booking_on_job(uuid) set schema private;
alter function public.owns_sheet(uuid) set schema private;
alter function public.owns_draft_sheet(uuid) set schema private;
alter function public.owns_sheet_path(text) set schema private;
alter function public.owns_draft_sheet_path(text) set schema private;

-- Re-point the functions that call each other at the new schema
create or replace function private.owns_booking(p_booking_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_active_user() and exists (
    select 1 from public.bookings
    where id = p_booking_id and driver_id = (select auth.uid())
  );
$$;

create or replace function private.has_booking_on_job(p_job_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_active_user() and exists (
    select 1 from public.bookings
    where job_id = p_job_id and driver_id = (select auth.uid())
  );
$$;

create or replace function private.owns_sheet(p_sheet_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_active_user() and exists (
    select 1
    from public.job_sheets s
    join public.bookings b on b.id = s.booking_id
    where s.id = p_sheet_id and b.driver_id = (select auth.uid())
  );
$$;

create or replace function private.owns_draft_sheet(p_sheet_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_active_user() and exists (
    select 1
    from public.job_sheets s
    join public.bookings b on b.id = s.booking_id
    where s.id = p_sheet_id and s.status = 'draft' and b.driver_id = (select auth.uid())
  );
$$;

create or replace function private.owns_sheet_path(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.owns_sheet(((storage.foldername(p_name))[1])::uuid)
    else false
  end;
$$;

create or replace function private.owns_draft_sheet_path(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case
    when (storage.foldername(p_name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then private.owns_draft_sheet(((storage.foldername(p_name))[1])::uuid)
    else false
  end;
$$;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;

-- Foreign key indexes
create index if not exists notifications_booking_idx on public.notifications (booking_id);
create index if not exists profiles_usual_truck_idx on public.profiles (usual_truck_id);
create index if not exists jobs_created_by_idx on public.jobs (created_by);
create index if not exists job_sheets_created_by_idx on public.job_sheets (created_by);
create index if not exists job_sheet_photos_uploaded_by_idx on public.job_sheet_photos (uploaded_by);
create index if not exists truck_downtime_created_by_idx on public.truck_downtime (created_by);
