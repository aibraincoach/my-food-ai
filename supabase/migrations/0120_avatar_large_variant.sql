-- Existing objects stay untouched: their largest stored copy is 256.
alter table public.profiles add column avatar_large_px integer not null default 256
  check (avatar_large_px in (256,384));

-- Explicit size is published atomically with the new immutable media identity.
create function public.set_avatar_with_cleanup(p_owner_id uuid,p_media_id uuid,p_large_px integer) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare owner_id uuid := p_owner_id; old_media_id uuid;
begin
  if owner_id is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_large_px is null or p_large_px not in (256,384) then raise exception 'Invalid avatar size' using errcode='22023'; end if;
  select avatar_media_id into old_media_id from public.profiles where id=owner_id for update;
  if not found then raise exception 'Profile missing' using errcode='P0002'; end if;
  if old_media_id is not distinct from p_media_id then return; end if;
  if old_media_id is not null then
    insert into public.jobs(post_id,kind,priority,status,payload)
      values(null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',owner_id,'avatar_media_id',old_media_id));
  end if;
  update public.profiles set avatar_media_id=p_media_id,avatar_large_px=p_large_px where id=owner_id;
end;
$$;
revoke all on function public.set_avatar_with_cleanup(uuid,uuid,integer) from public,anon,authenticated;
grant execute on function public.set_avatar_with_cleanup(uuid,uuid,integer) to service_role;

-- Older deployments call the two-argument form and still write 256/96.
create or replace function public.set_avatar_with_cleanup(p_owner_id uuid,p_media_id uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
  select public.set_avatar_with_cleanup(p_owner_id,p_media_id,256);
$$;
