begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';

-- Count successful submissions across all authors even after deletion or moderation.
-- Serialize the seed with inserts so a legacy writer cannot slip past the trigger.
lock table public.meal_comments in share row exclusive mode;
create table public.meal_comment_usage (
  post_id uuid primary key references public.posts(id) on delete cascade,
  used integer not null check (used between 1 and 500)
);
alter table public.meal_comment_usage enable row level security;
revoke all on public.meal_comment_usage from public,anon,authenticated;
insert into public.meal_comment_usage(post_id,used)
  select post_id,least(count(*),500)::integer from public.meal_comments group by post_id;

create function public.count_meal_comment_submission() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  insert into public.meal_comment_usage(post_id,used) values(new.post_id,1)
  on conflict(post_id) do update set used=public.meal_comment_usage.used+1
  where public.meal_comment_usage.used<500;
  if not found then raise exception 'Meal comment limit reached' using errcode='PT409'; end if;
  return new;
end $$;
revoke all on function public.count_meal_comment_submission() from public,anon,authenticated;
create trigger meal_comment_submission after insert on public.meal_comments
  for each row execute function public.count_meal_comment_submission();

-- The permanent counter is now the only per-meal cap: drop 0143's live-row
-- count, which it always reaches first and which shared its error code.
create or replace function public.add_meal_comment(p_post_id uuid,p_body text) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
  written_id uuid;
begin
  if actor is null then raise exception 'Meal unavailable' using errcode='42501'; end if;
  if p_body is null or char_length(p_body)>500 or p_body !~ '[^[:space:]]' then
    raise exception 'Invalid comment body' using errcode='22023';
  end if;
  -- Exclude a concurrent visibility update; the usage row serializes the cap.
  perform 1 from public.posts where id=p_post_id for no key update;
  if not found or not public.can_view_post(p_post_id) then
    raise exception 'Meal unavailable' using errcode='42501';
  end if;
  perform public.hit_meal_reaction_cap(actor,'meal_comment');
  insert into public.meal_comments(post_id,author_id,body) values(p_post_id,actor,btrim(p_body)) returning id into written_id;
  -- Null post_id keeps the normal retry/failure path from mutating meal analysis.
  insert into public.jobs(post_id,kind,payload)
  values(null,'screen_meal_comment',jsonb_build_object('comment_id',written_id));
  return written_id;
end $$;

create or replace function public.read_meal_reactions(p_post_id uuid,p_before_at timestamptz default null,p_before_id uuid default null,p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare actor uuid:=public.joined_uid();
begin
  if p_limit is null or p_limit not between 1 and 50 or (p_before_at is null)<>(p_before_id is null) then
    raise exception 'Invalid comment page' using errcode='22023';
  end if;
  if not public.meal_reaction_visible(p_post_id) then return null; end if;
  return jsonb_build_object(
    'like_count',(select count(*) from public.meal_likes where post_id=p_post_id),
    'liked_by_me',exists(select 1 from public.meal_likes where post_id=p_post_id and user_id=actor),
    'comment_full',actor is not null and exists(
      select 1 from public.meal_comment_usage where post_id=p_post_id and used=500
    ),
    'comment_count',(select count(*) from public.meal_comments where post_id=p_post_id and deleted_at is null and screen_status='allowed'),
    'comments',coalesce((select jsonb_agg(to_jsonb(page) order by page.created_at desc,page.id desc)
      from (select c.id,c.created_at,author.handle,c.screen_status,
        case when c.screen_status='blocked' then null else c.body end as body,
        coalesce(actor in (c.author_id,p.user_id),false) as can_delete
      from public.meal_comments c
      join public.posts p on p.id=c.post_id
      left join public.profiles author on author.id=c.author_id
      where c.post_id=p_post_id and c.deleted_at is null
        and (c.screen_status='allowed' or c.author_id=actor or (c.screen_status='pending' and p.user_id=actor))
        and (p_before_at is null or (c.created_at,c.id)<(p_before_at,p_before_id))
      order by c.created_at desc,c.id desc limit p_limit) page),'[]'::jsonb)
  );
end $$;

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
