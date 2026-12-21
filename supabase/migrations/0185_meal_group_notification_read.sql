-- #1810 Part 2: the Notifications page lists a grouping question only when its
-- one-per-sitting notification was actually sent and is still unanswered.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create or replace function public.read_meal_group_notifications() returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'anchor_post_id',q.anchor_post_id,'post_ids',q.post_ids,
   'count',cardinality(q.post_ids),'sent_at',q.sent_at) order by q.sent_at desc,q.id desc),'[]'::jsonb)
 from public.meal_group_questions q
 where q.user_id=auth.uid() and q.sent_at is not null and q.answered_at is null
  and cardinality(q.post_ids)>=3
  and not exists(select 1 from public.meal_group_posts gp where gp.post_id=any(q.post_ids))
  and not exists(select 1 from public.meal_group_dismissals d where d.user_id=q.user_id and d.anchor_post_id=q.anchor_post_id)
  and not exists(select 1 from public.posts x where x.id=any(q.post_ids) and (x.deleted_at is not null or x.status<>'ready'))
$$;
revoke all on function public.read_meal_group_notifications() from public,anon;
grant execute on function public.read_meal_group_notifications() to authenticated,service_role;

notify pgrst,'reload schema';
commit;
