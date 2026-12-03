-- Hydrex app, migration 3: automatic behaviour in the database

-- 1. New login -> inactive driver profile (office switches it on) ------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), '')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 2. Job sheets: stamp the submit time -----------------------------------------
create or replace function public.job_sheets_set_submitted_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'submitted' then
    if tg_op = 'INSERT' or old.status is distinct from 'submitted' then
      new.submitted_at := now();
    end if;
  else
    new.submitted_at := null;
  end if;
  return new;
end;
$$;

create trigger job_sheets_submitted_at
  before insert or update on public.job_sheets
  for each row execute function public.job_sheets_set_submitted_at();

-- 3. Jobs: record completed/cancelled times; clear the charge if not cancelled --
create or replace function public.jobs_set_status_times()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    new.completed_at := case when new.status = 'completed' then now() else null end;
    new.cancelled_at := case when new.status = 'cancelled' then now() else null end;
  end if;
  if new.status <> 'cancelled' then
    new.cancellation_charge := null;
  end if;
  return new;
end;
$$;

create trigger jobs_status_times
  before update on public.jobs
  for each row execute function public.jobs_set_status_times();

-- 4. Job status follows the job sheets ------------------------------------------
-- Completed only when every truck has a submitted sheet for every day of its
-- booking (Auckland dates). In progress once any sheet exists. A job with no
-- sheets, a cancelled job and an invoiced job are left alone.
create or replace function public.refresh_job_status(p_job_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_status text;
  v_invoiced timestamptz;
  v_unscheduled integer;
  v_total integer;
  v_done integer;
  v_any integer;
  v_new text;
begin
  select status, invoiced_at into v_status, v_invoiced
  from public.jobs where id = p_job_id;
  if not found or v_status = 'cancelled' or v_invoiced is not null then
    return;
  end if;

  select count(*) into v_any
  from public.job_sheets s
  join public.bookings b on b.id = s.booking_id
  where b.job_id = p_job_id;
  if v_any = 0 then
    return;
  end if;

  select count(*) into v_unscheduled
  from public.bookings where job_id = p_job_id and start_at is null;

  select count(*),
         count(*) filter (where exists (
           select 1 from public.job_sheets s
           where s.booking_id = req.booking_id
             and s.sheet_date = req.sheet_date
             and s.status = 'submitted'))
  into v_total, v_done
  from (
    select b.id as booking_id, d::date as sheet_date
    from public.bookings b
    cross join lateral generate_series(
      ((b.start_at at time zone 'Pacific/Auckland')::date)::timestamp,
      (((b.end_at - interval '1 microsecond') at time zone 'Pacific/Auckland')::date)::timestamp,
      interval '1 day') as d
    where b.job_id = p_job_id and b.start_at is not null
  ) req;

  if v_total > 0 and v_done = v_total and v_unscheduled = 0 then
    v_new := 'completed';
  else
    v_new := 'in_progress';
  end if;

  if v_new is distinct from v_status then
    update public.jobs set status = v_new where id = p_job_id;
  end if;
end;
$$;

create or replace function public.tg_refresh_job_from_sheet()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_job uuid;
begin
  select job_id into v_job from public.bookings
  where id = coalesce(new.booking_id, old.booking_id);
  if v_job is not null then
    perform public.refresh_job_status(v_job);
  end if;
  return null;
end;
$$;

create trigger job_sheets_refresh_job
  after insert or update or delete on public.job_sheets
  for each row execute function public.tg_refresh_job_from_sheet();

create or replace function public.tg_refresh_job_from_booking()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public.refresh_job_status(coalesce(new.job_id, old.job_id));
  return null;
end;
$$;

create trigger bookings_refresh_job
  after insert or update or delete on public.bookings
  for each row execute function public.tg_refresh_job_from_booking();

-- 5. In-app alerts for drivers ---------------------------------------------------
create or replace function public.notify_booking_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_client text;
  v_when text := '';
  v_ref record;
begin
  if tg_op = 'DELETE' then
    v_ref := old;
  else
    v_ref := new;
  end if;

  select client_name into v_client from public.jobs where id = v_ref.job_id;
  v_client := coalesce(v_client, 'a job');
  if v_ref.start_at is not null then
    v_when := ' on ' || to_char(v_ref.start_at at time zone 'Pacific/Auckland', 'DD/MM/YYYY FMHH12:MI am');
  end if;

  if tg_op = 'INSERT' then
    if new.driver_id is not null then
      insert into public.notifications (user_id, booking_id, message)
      values (new.driver_id, new.id, 'New job: ' || v_client || v_when);
    end if;

  elsif tg_op = 'UPDATE' then
    if new.driver_id is distinct from old.driver_id then
      if old.driver_id is not null then
        insert into public.notifications (user_id, booking_id, message)
        values (old.driver_id, null, 'You have been taken off the job for ' || v_client);
      end if;
      if new.driver_id is not null then
        insert into public.notifications (user_id, booking_id, message)
        values (new.driver_id, new.id, 'New job: ' || v_client || v_when);
      end if;
    elsif new.driver_id is not null
      and (new.start_at is distinct from old.start_at
        or new.end_at is distinct from old.end_at
        or new.truck_id is distinct from old.truck_id) then
      insert into public.notifications (user_id, booking_id, message)
      values (new.driver_id, new.id, 'Job changed: ' || v_client || v_when);
    end if;

  elsif tg_op = 'DELETE' then
    if old.driver_id is not null then
      insert into public.notifications (user_id, booking_id, message)
      values (old.driver_id, null, 'Job removed: ' || v_client);
    end if;
  end if;

  return null;
end;
$$;

create trigger bookings_notify
  after insert or update or delete on public.bookings
  for each row execute function public.notify_booking_change();

create or replace function public.notify_job_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    insert into public.notifications (user_id, booking_id, message)
    select b.driver_id, b.id, 'Job cancelled: ' || new.client_name
    from public.bookings b
    where b.job_id = new.id and b.driver_id is not null;
  elsif new.status <> 'cancelled' and (
       new.client_name is distinct from old.client_name
    or new.scope is distinct from old.scope
    or new.site_address is distinct from old.site_address
    or new.site_contact is distinct from old.site_contact) then
    insert into public.notifications (user_id, booking_id, message)
    select b.driver_id, b.id, 'Job details changed: ' || new.client_name
    from public.bookings b
    where b.job_id = new.id and b.driver_id is not null;
  end if;
  return null;
end;
$$;

create trigger jobs_notify
  after update on public.jobs
  for each row execute function public.notify_job_change();

-- 6. Clash check for the booking screens ----------------------------------------
-- Returns bookings (not cancelled) and downtime that overlap the given truck and
-- time range. The office sees the warning and can override it.
create or replace function public.find_clashes(
  p_truck_id uuid,
  p_start timestamptz,
  p_end timestamptz,
  p_exclude_booking_id uuid default null
)
returns table (
  kind text,
  item_id uuid,
  label text,
  start_at timestamptz,
  end_at timestamptz
)
language sql stable
set search_path = ''
as $$
  select 'booking'::text, b.id, j.client_name, b.start_at, b.end_at
  from public.bookings b
  join public.jobs j on j.id = b.job_id
  where b.truck_id = p_truck_id
    and b.start_at < p_end and b.end_at > p_start
    and b.id is distinct from p_exclude_booking_id
    and j.status <> 'cancelled'
  union all
  select 'downtime'::text, d.id, d.reason, d.start_at, d.end_at
  from public.truck_downtime d
  where d.truck_id = p_truck_id
    and d.start_at < p_end and d.end_at > p_start;
$$;

-- 7. Ready to invoice list (office only through the jobs rules) -----------------
create view public.ready_to_invoice
with (security_invoker = true) as
select
  j.id,
  j.client_name,
  j.site_address,
  j.purchase_order,
  j.status,
  j.cancellation_charge,
  coalesce(j.completed_at, j.cancelled_at) as ready_since,
  (nullif(btrim(j.purchase_order), '') is null) as missing_purchase_order
from public.jobs j
where j.invoiced_at is null
  and (j.status = 'completed'
       or (j.status = 'cancelled' and j.cancellation_charge = 'charge'));

-- Function and view access -------------------------------------------------------
revoke execute on function
  public.handle_new_user(),
  public.refresh_job_status(uuid),
  public.tg_refresh_job_from_sheet(),
  public.tg_refresh_job_from_booking(),
  public.notify_booking_change(),
  public.notify_job_change(),
  public.job_sheets_set_submitted_at(),
  public.jobs_set_status_times(),
  public.set_updated_at()
  from public, anon, authenticated;

revoke execute on function public.find_clashes(uuid, timestamptz, timestamptz, uuid) from public, anon;
grant execute on function public.find_clashes(uuid, timestamptz, timestamptz, uuid) to authenticated;

revoke all on public.ready_to_invoice from anon;
grant select on public.ready_to_invoice to authenticated;
