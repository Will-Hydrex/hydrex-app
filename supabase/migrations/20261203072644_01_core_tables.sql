-- Hydrex app, migration 1: core tables
-- Times are stored as timestamptz (UTC) and shown in Pacific/Auckland by the app.

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Trucks ---------------------------------------------------------------
create table public.trucks (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- People (one row per login) -------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text not null default '',
  role text not null default 'driver' check (role in ('office', 'driver')),
  active boolean not null default false,
  usual_truck_id uuid references public.trucks (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Jobs (the client-level record) ---------------------------------------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  client_name text not null check (btrim(client_name) <> ''),
  scope text,
  purchase_order text,
  site_address text,
  site_contact text,
  status text not null default 'booked'
    check (status in ('booked', 'in_progress', 'completed', 'cancelled')),
  cancellation_charge text check (cancellation_charge in ('charge', 'no_charge')),
  completed_at timestamptz,
  cancelled_at timestamptz,
  invoiced_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger jobs_updated_at before update on public.jobs
  for each row execute function public.set_updated_at();
create index jobs_status_idx on public.jobs (status);

-- Bookings: one truck on one job, for a date and time range ------------
-- A job can have several bookings (several trucks). A booking can span days.
-- Only the truck is compulsory; the driver and times can be added later.
create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.jobs (id) on delete cascade,
  truck_id uuid not null references public.trucks (id) on delete restrict,
  driver_id uuid references public.profiles (id) on delete set null,
  start_at timestamptz,
  end_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint bookings_times_check check (
    (start_at is null) = (end_at is null)
    and (end_at is null or end_at > start_at)
  )
);
create trigger bookings_updated_at before update on public.bookings
  for each row execute function public.set_updated_at();
create index bookings_job_idx on public.bookings (job_id);
create index bookings_truck_start_idx on public.bookings (truck_id, start_at);
create index bookings_driver_idx on public.bookings (driver_id);

-- Truck downtime (office only) -----------------------------------------
create table public.truck_downtime (
  id uuid primary key default gen_random_uuid(),
  truck_id uuid not null references public.trucks (id) on delete cascade,
  reason text not null check (reason in ('maintenance', 'repair', 'cof_inspection', 'other')),
  notes text,
  all_day boolean not null default true,
  start_at timestamptz not null,
  end_at timestamptz not null,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_at > start_at)
);
create trigger truck_downtime_updated_at before update on public.truck_downtime
  for each row execute function public.set_updated_at();
create index truck_downtime_truck_idx on public.truck_downtime (truck_id, start_at);

-- Job sheets: one per truck per job per day ----------------------------
-- Compulsory when submitted: scope completed, time arrived, time left.
-- The id can be created on the phone, so a draft and its photos can be
-- saved without signal and uploaded later.
create table public.job_sheets (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete restrict,
  sheet_date date not null,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  scope_completed text,
  time_arrived time,
  time_left time,
  delays_issues text,
  submitted_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id, sheet_date),
  constraint job_sheets_submitted_check check (
    status = 'draft'
    or (
      nullif(btrim(scope_completed), '') is not null
      and time_arrived is not null
      and time_left is not null
    )
  )
);
create trigger job_sheets_updated_at before update on public.job_sheets
  for each row execute function public.set_updated_at();
create index job_sheets_booking_idx on public.job_sheets (booking_id);

-- Photos attached to a job sheet ---------------------------------------
create table public.job_sheet_photos (
  id uuid primary key default gen_random_uuid(),
  sheet_id uuid not null references public.job_sheets (id) on delete restrict,
  storage_path text not null unique,
  file_size integer,
  uploaded_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index job_sheet_photos_sheet_idx on public.job_sheet_photos (sheet_id);

-- In-app alerts for drivers --------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete set null,
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

-- Row level security on everything (policies come in migration 2) -------
alter table public.trucks enable row level security;
alter table public.profiles enable row level security;
alter table public.jobs enable row level security;
alter table public.bookings enable row level security;
alter table public.truck_downtime enable row level security;
alter table public.job_sheets enable row level security;
alter table public.job_sheet_photos enable row level security;
alter table public.notifications enable row level security;

-- Nobody who is not signed in gets any access
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke execute on functions from anon, public;
