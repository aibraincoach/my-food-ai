-- A worker records this only after the original and sharp-v2 recipe copies have
-- been written and read-back verified in both stores. No browser/publisher RPC changes.
alter table public.post_media add column mirror_revision text
  check (mirror_revision is null or mirror_revision ~ '^sharp-v[0-9]+:[a-f0-9]{64}$');
comment on column public.post_media.mirror_revision is
  'Recipe version and server SHA256 of primary original; NULL until the worker verifies the original and sharp-v2 320/640/1600 WebP copies in both stores; excludes feed JPEGs and legacy recipes.';

-- Owners may edit their media rows through existing RLS. Only the worker's
-- service principal may certify mirror bytes. Changing a path invalidates it.
create function public.guard_photo_mirror_readiness() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('anon','authenticated') then
    if (tg_op = 'INSERT' and new.mirror_revision is not null)
      or (tg_op = 'UPDATE' and new.mirror_revision is distinct from old.mirror_revision) then
      raise exception 'Photo mirror readiness is server managed' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'UPDATE' and new.storage_path is distinct from old.storage_path then
    new.mirror_revision := null;
  end if;
  return new;
end;
$$;
create trigger guard_photo_mirror_readiness before insert or update on public.post_media
for each row execute function public.guard_photo_mirror_readiness();

-- Dual-mode avatar changes must retain cleanup keys after a committed profile
-- update. Only the authenticated server route may admit this service operation.
create function public.set_avatar_with_cleanup(p_owner_id uuid,p_media_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  owner_id uuid := p_owner_id;
  old_media_id uuid;
begin
  if owner_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select avatar_media_id into old_media_id from public.profiles where id=owner_id for update;
  if not found then
    raise exception 'Profile missing' using errcode = 'P0002';
  end if;
  if old_media_id is not distinct from p_media_id then return; end if;
  if old_media_id is not null then
    insert into public.jobs(post_id,kind,priority,status,payload)
      values(null,'media_cleanup',200,'queued',jsonb_build_object('owner_id',owner_id,'avatar_media_id',old_media_id));
  end if;
  update public.profiles set avatar_media_id=p_media_id where id=owner_id;
end;
$$;
revoke all on function public.set_avatar_with_cleanup(uuid,uuid) from public,anon,authenticated;
grant execute on function public.set_avatar_with_cleanup(uuid,uuid) to service_role;
