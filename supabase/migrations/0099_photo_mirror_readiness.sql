-- A worker records this only after the original and all recipe copies have
-- been written and read-back verified in both stores. No browser/publisher RPC changes.
alter table public.post_media add column mirror_revision text
  check (mirror_revision is null or mirror_revision ~ '^sharp-v[0-9]+:[a-f0-9]{64}$');
comment on column public.post_media.mirror_revision is
  'Recipe version and server SHA256 of primary original; NULL until the worker verifies the original and all copies in both stores.';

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
