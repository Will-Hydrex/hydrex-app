-- Hydrex app, migration 2: roles and row level security
-- Two roles: office (sees and changes everything) and driver (sees only their
-- own bookings, jobs, sheets and alerts). A new login starts as an inactive
-- driver and sees nothing until the office switches it on.
-- NOTE: the helper functions below were moved to the private schema in
-- migration 5, which also repoints the functions that call each other.

create or replace function public.is_active_user()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active
  );
$$;

create or replace function public.is_office()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active and role = 'office'
  );
$$;

create or replace function public.owns_booking(p_booking_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_active_user() and exists (
    select 1 from public.bookings
    where id = p_booking_id and driver_id = (select auth.uid())
  );
$$;

create or replace function public.has_booking_on_job(p_job_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_active_user() and exists (
    select 1 from public.bookings
    where job_id = p_job_id and driver_id = (select auth.uid())
  );
$$;

create or replace function public.owns_sheet(p_sheet_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_active_user() and exists (
    select 1
    from public.job_sheets s
    join public.bookings b on b.id = s.booking_id
    where s.id = p_sheet_id and b.driver_id = (select auth.uid())
  );
$$;

create or replace function public.owns_draft_sheet(p_sheet_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_active_user() and exists (
    select 1
    from public.job_sheets s
    join public.bookings b on b.id = s.booking_id
    where s.id = p_sheet_id and s.status = 'draft' and b.driver_id = (select auth.uid())
  );
$$;

revoke execute on function
  public.is_active_user(), public.is_office(), public.owns_booking(uuid),
  public.has_booking_on_job(uuid), public.owns_sheet(uuid), public.owns_draft_sheet(uuid)
  from public, anon;
grant execute on function
  public.is_active_user(), public.is_office(), public.owns_booking(uuid),
  public.has_booking_on_job(uuid), public.owns_sheet(uuid), public.owns_draft_sheet(uuid)
  to authenticated;

-- trucks: any active user can read; office changes ------------------------
create policy trucks_select on public.trucks for select to authenticated
  using (public.is_active_user());
create policy trucks_insert on public.trucks for insert to authenticated
  with check (public.is_office());
create policy trucks_update on public.trucks for update to authenticated
  using (public.is_office()) with check (public.is_office());
create policy trucks_delete on public.trucks for delete to authenticated
  using (public.is_office());

-- profiles: own row, or everything for office ------------------------------
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.is_office());
create policy profiles_update on public.profiles for update to authenticated
  using (public.is_office()) with check (public.is_office());

-- jobs ---------------------------------------------------------------------
create policy jobs_select on public.jobs for select to authenticated
  using (public.is_office() or public.has_booking_on_job(id));
create policy jobs_insert on public.jobs for insert to authenticated
  with check (public.is_office());
create policy jobs_update on public.jobs for update to authenticated
  using (public.is_office()) with check (public.is_office());
create policy jobs_delete on public.jobs for delete to authenticated
  using (public.is_office());

-- bookings -----------------------------------------------------------------
create policy bookings_select on public.bookings for select to authenticated
  using (public.is_office() or (driver_id = (select auth.uid()) and public.is_active_user()));
create policy bookings_insert on public.bookings for insert to authenticated
  with check (public.is_office());
create policy bookings_update on public.bookings for update to authenticated
  using (public.is_office()) with check (public.is_office());
create policy bookings_delete on public.bookings for delete to authenticated
  using (public.is_office());

-- truck downtime: office only ---------------------------------------------
create policy truck_downtime_select on public.truck_downtime for select to authenticated
  using (public.is_office());
create policy truck_downtime_insert on public.truck_downtime for insert to authenticated
  with check (public.is_office());
create policy truck_downtime_update on public.truck_downtime for update to authenticated
  using (public.is_office()) with check (public.is_office());
create policy truck_downtime_delete on public.truck_downtime for delete to authenticated
  using (public.is_office());

-- job sheets ----------------------------------------------------------------
-- Drivers: read, start and submit sheets on their own bookings. Once a sheet is
-- submitted only the office can change it. Only the office can delete.
create policy job_sheets_select on public.job_sheets for select to authenticated
  using (public.is_office() or public.owns_booking(booking_id));
create policy job_sheets_insert on public.job_sheets for insert to authenticated
  with check (
    public.is_office()
    or (public.owns_booking(booking_id) and created_by = (select auth.uid()))
  );
create policy job_sheets_update on public.job_sheets for update to authenticated
  using (
    public.is_office()
    or (status = 'draft' and public.owns_booking(booking_id))
  )
  with check (
    public.is_office()
    or public.owns_booking(booking_id)
  );
create policy job_sheets_delete on public.job_sheets for delete to authenticated
  using (public.is_office());

-- photos ---------------------------------------------------------------------
-- Drivers can add photos to their own sheets (also after submitting, so photos
-- queued without signal can still upload) and remove them only while a draft.
create policy job_sheet_photos_select on public.job_sheet_photos for select to authenticated
  using (public.is_office() or public.owns_sheet(sheet_id));
create policy job_sheet_photos_insert on public.job_sheet_photos for insert to authenticated
  with check (
    public.is_office()
    or (public.owns_sheet(sheet_id) and uploaded_by = (select auth.uid()))
  );
create policy job_sheet_photos_delete on public.job_sheet_photos for delete to authenticated
  using (public.is_office() or public.owns_draft_sheet(sheet_id));

-- alerts: each person sees their own and can mark them read ------------------
create policy notifications_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()) and public.is_active_user());
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and public.is_active_user())
  with check (user_id = (select auth.uid()));
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Drivers cannot change their own role or active flag: only the office can
-- update profiles (policy above), and there is no insert or delete policy.
