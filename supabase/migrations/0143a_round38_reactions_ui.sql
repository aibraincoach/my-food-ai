begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';

-- Check the author's submitted comment independently of its position in the
-- paged discussion. Never expose its text or another person's pending verdict.
create function public.read_my_meal_comment_status(p_post_id uuid,p_comment_id uuid)
returns text
language sql stable security definer set search_path=public,pg_temp as $$
  select c.screen_status
  from public.meal_comments c
  where c.id=p_comment_id and c.post_id=p_post_id
    and c.author_id=public.joined_uid() and c.deleted_at is null
    and public.can_view_post(c.post_id)
$$;
revoke all on function public.read_my_meal_comment_status(uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_my_meal_comment_status(uuid,uuid) to authenticated;

-- Group likes by meal before the bell's page limit. Comments only enter the
-- bell once allowed, and removing a comment removes its notification.
create function public.read_my_meal_reaction_bell()
returns table (
  kind text, post_id uuid, comment_id uuid, handle text, other_count integer,
  comment_body text, occurred_at timestamptz, photo_id uuid
)
language sql stable security definer set search_path=public,pg_temp as $$
  with owner as (select public.joined_uid() as id),
  meals as (
    select p.id from public.posts p, owner
    where p.user_id=owner.id and p.deleted_at is null
  ),
  likes as (
    select l.post_id, l.user_id, l.created_at,
      count(*) over (partition by l.post_id)::integer-1 as other_count,
      row_number() over (partition by l.post_id order by l.created_at desc,l.user_id) as recent
    from public.meal_likes l join meals m on m.id=l.post_id cross join owner
    where l.user_id<>owner.id
  ),
  activity as (
    select 'like'::text as kind,l.post_id,null::uuid as comment_id,l.user_id as author_id,
      l.other_count,null::text as comment_body,l.created_at as occurred_at
    from likes l where l.recent=1
    union all
    select 'comment',c.post_id,c.id,c.author_id,0,c.body,coalesce(c.screened_at,c.created_at)
    from public.meal_comments c join meals m on m.id=c.post_id cross join owner
    where c.author_id<>owner.id and c.deleted_at is null and c.screen_status='allowed'
  )
  select a.kind,a.post_id,a.comment_id,p.handle,a.other_count,a.comment_body,a.occurred_at,
    (select pm.id from public.post_media pm
      where pm.post_id=a.post_id and pm.kind='photo'
      order by pm.position,pm.id limit 1)
  from activity a join public.profiles p on p.id=a.author_id
  order by a.occurred_at desc,a.post_id,a.kind,a.comment_id
  limit 30
$$;
revoke all on function public.read_my_meal_reaction_bell() from public,anon,authenticated;
grant execute on function public.read_my_meal_reaction_bell() to authenticated;

commit;
