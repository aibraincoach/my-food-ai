-- #1468: admin report list thumbnails — authorize without per-thumb content audit rows.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.admin_read_photo_thumb(p_actor uuid,p_post uuid,p_media uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare photo jsonb;
begin
 perform public.require_admin_actor(p_actor);
 select jsonb_build_object('storage_path',m.storage_path)
  into photo
  from public.post_media m
  join public.posts p on p.id=m.post_id
  where p.id=p_post and p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
   and m.id=p_media and m.kind='photo';
 if photo is null then raise exception 'Unavailable' using errcode='42501'; end if;
 return photo;
end$$;
revoke all on function public.admin_read_photo_thumb(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_read_photo_thumb(uuid,uuid,uuid) to service_role;

notify pgrst,'reload schema';
commit;