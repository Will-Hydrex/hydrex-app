-- Site contact phone, plus one function that saves a job and its truck bookings
-- together, so a job is never left half saved.

alter table public.jobs add column if not exists site_contact_phone text;

-- Drivers are told when the site contact (name or phone) changes, too.
create or replace function public.notify_job_change()
returns trigger
language plpgsql
security definer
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
    or new.site_contact is distinct from old.site_contact
    or new.site_contact_phone is distinct from old.site_contact_phone) then
    insert into public.notifications (user_id, booking_id, message)
    select b.driver_id, b.id, 'Job details changed: ' || new.client_name
    from public.bookings b
    where b.job_id = new.id and b.driver_id is not null;
  end if;
  return null;
end;
$$;

-- p_job: client_name, scope, purchase_order, site_address, site_contact, site_contact_phone
-- p_bookings: a list of { truck_id, driver_id, start_at, end_at }, one per truck.
-- Runs as the signed-in person, so the normal security rules still apply.
create or replace function public.save_job(p_job_id uuid, p_job jsonb, p_bookings jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid := p_job_id;
  v_item jsonb;
  v_truck uuid;
  v_trucks uuid[] := '{}';
begin
  if not private.is_office() then
    raise exception 'Only the office can save jobs.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_bookings) is distinct from 'array' or jsonb_array_length(p_bookings) = 0 then
    raise exception 'Add at least one truck.' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.jobs (client_name, scope, purchase_order, site_address, site_contact, site_contact_phone)
    values (
      btrim(p_job->>'client_name'),
      nullif(btrim(p_job->>'scope'), ''),
      nullif(btrim(p_job->>'purchase_order'), ''),
      nullif(btrim(p_job->>'site_address'), ''),
      nullif(btrim(p_job->>'site_contact'), ''),
      nullif(btrim(p_job->>'site_contact_phone'), '')
    )
    returning id into v_id;
  else
    update public.jobs set
      client_name = btrim(p_job->>'client_name'),
      scope = nullif(btrim(p_job->>'scope'), ''),
      purchase_order = nullif(btrim(p_job->>'purchase_order'), ''),
      site_address = nullif(btrim(p_job->>'site_address'), ''),
      site_contact = nullif(btrim(p_job->>'site_contact'), ''),
      site_contact_phone = nullif(btrim(p_job->>'site_contact_phone'), '')
    where id = v_id;
    if not found then
      raise exception 'That job could not be found.' using errcode = 'P0001';
    end if;
  end if;

  for v_item in select * from jsonb_array_elements(p_bookings) loop
    v_truck := (v_item->>'truck_id')::uuid;
    if v_truck = any (v_trucks) then
      raise exception 'The same truck is listed twice.' using errcode = 'P0001';
    end if;
    v_trucks := v_trucks || v_truck;
  end loop;

  -- Trucks taken off the job. A truck that already has a job sheet cannot be removed.
  delete from public.bookings where job_id = v_id and not (truck_id = any (v_trucks));

  for v_item in select * from jsonb_array_elements(p_bookings) loop
    update public.bookings set
      driver_id = nullif(v_item->>'driver_id', '')::uuid,
      start_at = (v_item->>'start_at')::timestamptz,
      end_at = (v_item->>'end_at')::timestamptz
    where job_id = v_id and truck_id = (v_item->>'truck_id')::uuid;
    if not found then
      insert into public.bookings (job_id, truck_id, driver_id, start_at, end_at)
      values (v_id, (v_item->>'truck_id')::uuid, nullif(v_item->>'driver_id', '')::uuid,
              (v_item->>'start_at')::timestamptz, (v_item->>'end_at')::timestamptz);
    end if;
  end loop;

  return v_id;
end;
$$;

revoke all on function public.save_job(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_job(uuid, jsonb, jsonb) to authenticated;
