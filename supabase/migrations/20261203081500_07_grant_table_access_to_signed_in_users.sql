-- Hydrex app, migration 7: let signed-in users use the tables.
-- Row level security (migration 2) still decides which rows each person can see
-- and change. Signed-out visitors (anon) still get nothing.

grant select, insert, update, delete on public.trucks to authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.jobs to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;
grant select, insert, update, delete on public.truck_downtime to authenticated;
grant select, insert, update, delete on public.job_sheets to authenticated;
grant select, insert, delete on public.job_sheet_photos to authenticated;
grant select on public.notifications to authenticated;
-- alerts: the only thing a person can change is whether they have read it
grant update (read_at) on public.notifications to authenticated;
