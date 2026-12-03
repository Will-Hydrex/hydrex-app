-- Hydrex app, migration 6: a booking must have a start and finish date and time.
-- (The tables were empty, so nothing existing was affected.)
alter table public.bookings drop constraint bookings_times_check;
alter table public.bookings alter column start_at set not null;
alter table public.bookings alter column end_at set not null;
alter table public.bookings add constraint bookings_times_check check (end_at > start_at);
