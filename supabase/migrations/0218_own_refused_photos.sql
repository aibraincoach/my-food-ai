-- #2019: the owner's own photos that nobody else is shown, because their safety check said no or gave no answer. Apply before the app that reads it.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
-- Only the caller's own meals, only once the work on a meal has ended, and only meals others could see. It never says why.
create function public.own_refused_photos(p_posts uuid[]) returns table(post_id uuid,media_id uuid)
language sql stable security definer set search_path=public,pg_temp as $$
 select s.post_id,s.media_id from public.post_photo_screens s join public.posts p on p.id=s.post_id
 where s.post_id=any(p_posts[1:200]) and p.user_id=auth.uid() and p.deleted_at is null and p.visibility<>'only_me'
  and p.status not in('queued','processing') and s.verdict not in('pending','none') and not s.released
$$;
revoke all on function public.own_refused_photos(uuid[]) from public,anon,service_role;
grant execute on function public.own_refused_photos(uuid[]) to authenticated;
notify pgrst,'reload schema';
commit;
