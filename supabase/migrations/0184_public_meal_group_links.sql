-- #1810 Part 2: public-safe group links for feeds. A group is revealed only when
-- every member is a ready, undeleted post that the caller may see (everyone, or
-- the caller's own meal). Old single-photo share links never call this.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.public_meal_group_links(p_post_ids uuid[]) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('group_id',g.group_id,'post_id',g.post_id,'position',g.position) order by g.group_id,g.position),'[]'::jsonb)
 from public.meal_group_posts g
 where g.group_id in (select distinct gp.group_id from public.meal_group_posts gp where gp.post_id=any(p_post_ids))
  and (select count(*) from public.meal_group_posts m where m.group_id=g.group_id)>=2
  and (select bool_and(p.deleted_at is null and p.status='ready' and public.photo_screen_allows(p.id,auth.uid()) and (
        p.visibility='everyone' or p.user_id=auth.uid()
        or (auth.uid() is not null and p.visibility='followers' and exists(
          select 1 from public.follows f where f.follower_id=auth.uid() and f.followee_id=p.user_id and f.status='accepted'))))
       from public.meal_group_posts m join public.posts p on p.id=m.post_id where m.group_id=g.group_id)
$$;
revoke all on function public.public_meal_group_links(uuid[]) from public;
grant execute on function public.public_meal_group_links(uuid[]) to anon,authenticated,service_role;

notify pgrst,'reload schema';
commit;
