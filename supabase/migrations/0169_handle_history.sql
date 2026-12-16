begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

-- A handle left behind stays reserved to its owner for 14 days and keeps
-- /people/<old> redirecting to the owner's current handle (Round 46 #1621).
create table public.handle_history (
  old_handle text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  -- clock_timestamp() keeps same-transaction renames ordered for the 5-row cap;
  -- expiry checks use now() (transaction time), which is equivalent in practice.
  changed_at timestamptz not null default clock_timestamp()
);
create index handle_history_user on public.handle_history(user_id, changed_at desc);
alter table public.handle_history enable row level security;
revoke all on public.handle_history from public, anon, authenticated;

-- Enforce the reservation for signups and handle changes, and record the handle
-- being left. A reserved handle raises unique_violation so the existing
-- taken-handle handling in signup and PATCH /api/profile/handle reports it.
create function public.guard_profile_handle() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.handle is null then return new; end if;
  new.handle := btrim(new.handle);
  if new.handle = '' then return new; end if;
  if tg_op = 'UPDATE' and nullif(btrim(old.handle), '') is not null and lower(btrim(old.handle)) = lower(new.handle) then
    return new;
  end if;
  -- Serialize claims and releases of the same handle so a concurrent rename
  -- cannot slip past the reservation before its history row commits.
  perform pg_advisory_xact_lock(k) from (
    select distinct hashtextextended('profile-handle:' || h, 0) as k
    from unnest(array[lower(new.handle), case when tg_op = 'UPDATE' then lower(btrim(old.handle)) end]) h
    where h is not null
    order by 1
  ) locked;
  if exists (
    select 1 from public.handle_history h
    where h.old_handle = lower(new.handle) and h.user_id <> new.id
      and h.changed_at > now() - interval '14 days'
  ) then
    raise exception 'handle reserved' using errcode = '23505';
  end if;
  -- The owner taking their own old handle back releases that reservation;
  -- expired reservations for the new handle are cleared.
  delete from public.handle_history h
    where h.old_handle = lower(new.handle)
      and (h.user_id = new.id or h.changed_at <= now() - interval '14 days');
  if tg_op = 'UPDATE' and nullif(btrim(old.handle), '') is not null then
    insert into public.handle_history(old_handle, user_id, changed_at)
      values (lower(btrim(old.handle)), new.id, clock_timestamp())
      on conflict (old_handle) do update
        set user_id = excluded.user_id, changed_at = excluded.changed_at;
    -- Bound how many handles one account can reserve at once (anti-hoarding).
    delete from public.handle_history h
      where h.user_id = new.id
        and h.old_handle not in (
          select recent.old_handle from public.handle_history recent
          where recent.user_id = new.id
          order by recent.changed_at desc, recent.old_handle
          limit 5
        );
  end if;
  return new;
end
$$;
revoke all on function public.guard_profile_handle() from public, anon, authenticated;
create trigger guard_profile_handle
before insert or update of handle on public.profiles
for each row execute function public.guard_profile_handle();

-- Indexed old-handle lookup for the /people/<old> redirect: one primary-key read.
create function public.resolve_previous_handle(p_handle text) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select p.handle from public.handle_history h
    join public.profiles p on p.id = h.user_id
  where h.old_handle = lower(btrim(p_handle))
    and h.changed_at > now() - interval '14 days'
    and lower(p.handle) <> h.old_handle
$$;
revoke all on function public.resolve_previous_handle(text) from public, anon, authenticated;
grant execute on function public.resolve_previous_handle(text) to anon, authenticated;

commit;
