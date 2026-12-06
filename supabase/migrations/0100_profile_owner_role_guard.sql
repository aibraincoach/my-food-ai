-- Role immutability must not prevent an existing admin from saving their profile.
-- Keep owner-only RLS, and enforce role changes independently of the row's role.
create function public.guard_profile_role_change() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user in ('anon', 'authenticated') and new.role is distinct from old.role then
    raise exception 'Profile role is server managed' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard_profile_role_change before update on public.profiles
for each row execute function public.guard_profile_role_change();

alter policy profiles_owner_update on public.profiles
  with check (auth.uid() = id);
