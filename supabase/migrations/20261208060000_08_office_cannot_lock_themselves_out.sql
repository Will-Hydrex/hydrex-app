-- Stops anyone changing their own role or switching off their own login.
-- This keeps the office from locking itself out by mistake.
create or replace function private.protect_own_login()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.id = (select auth.uid())
     and (new.role is distinct from old.role or new.active is distinct from old.active) then
    raise exception 'You cannot change your own role or switch off your own login.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_own_login on public.profiles;
create trigger protect_own_login
  before update on public.profiles
  for each row execute function private.protect_own_login();
