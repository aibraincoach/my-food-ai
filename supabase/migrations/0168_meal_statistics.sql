begin;
set local lock_timeout = '1s';
set local statement_timeout = '30s';

alter table public.follows add column accepted_at timestamptz;
-- Existing accepted follows were accepted at creation (no separate accept time was stored before).
update public.follows set accepted_at = created_at where status = 'accepted';

create function public.stamp_follow_acceptance() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.status = 'accepted' then
    if tg_op = 'INSERT' then
      new.accepted_at := now();
    elsif old.status <> 'accepted' then
      new.accepted_at := now();
    else
      new.accepted_at := old.accepted_at;
    end if;
  else
    new.accepted_at := null;
  end if;
  return new;
end
$$;
revoke all on function public.stamp_follow_acceptance() from public, anon, authenticated;
create trigger stamp_follow_acceptance
before insert or update on public.follows
for each row execute function public.stamp_follow_acceptance();

create table public.meal_daily_statistics (
  post_id uuid not null references public.posts(id) on delete cascade,
  day date not null,
  views bigint not null check (views >= 0),
  link_opens bigint not null check (link_opens >= 0),
  primary key (post_id, day)
);
alter table public.meal_daily_statistics enable row level security;
revoke all on public.meal_daily_statistics from public, anon, authenticated;
grant select on public.meal_daily_statistics to authenticated;
create policy meal_statistics_owner on public.meal_daily_statistics
  for select to authenticated
  using (exists (select 1 from public.posts where posts.id = meal_daily_statistics.post_id and posts.user_id = auth.uid()));

-- Server handlers call this only after their existing audience or capability
-- checks admit the meal. Nothing about the visitor is persisted.
create function public.record_meal_statistics(
  p_post_ids uuid[], p_viewer_id uuid, p_view boolean, p_link_open boolean
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if coalesce(cardinality(p_post_ids), 0) not between 1 and 40
    or not (p_view is true or p_link_open is true) then
    raise exception 'Invalid meal statistics event' using errcode = '22023';
  end if;

  insert into public.meal_daily_statistics (post_id, day, views, link_opens)
  select p.id, (now() at time zone 'UTC')::date,
    case when p_view then 1 else 0 end,
    case when p_link_open then 1 else 0 end
  from public.posts p
  where p.id = any(p_post_ids)
    and p.user_id is distinct from p_viewer_id
    and p.deleted_at is null and p.status = 'ready'
  order by p.id
  on conflict (post_id, day) do update
    set views = meal_daily_statistics.views + excluded.views,
        link_opens = meal_daily_statistics.link_opens + excluded.link_opens;
end
$$;
revoke all on function public.record_meal_statistics(uuid[],uuid,boolean,boolean) from public, anon, authenticated;
grant execute on function public.record_meal_statistics(uuid[],uuid,boolean,boolean) to service_role;

create function public.read_meal_statistics(p_post_id uuid, p_this_week boolean)
returns table (views bigint, link_opens bigint, likes bigint, comments bigint, new_followers bigint)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  viewer uuid := public.joined_uid();
  week_start date := date_trunc('week', now() at time zone 'UTC')::date;
  since timestamptz := week_start::timestamp at time zone 'UTC';
begin
  if viewer is null or (p_post_id is not null and not exists (
    select 1 from public.posts p where p.id = p_post_id and p.user_id = viewer and p.deleted_at is null and p.status = 'ready'
  )) then
    return;
  end if;

  return query
  with owned as materialized (
    select p.id from public.posts p where p.user_id = viewer
      and p.deleted_at is null and p.status = 'ready' and (p_post_id is null or p.id = p_post_id)
  ), activity as (
    select coalesce(sum(d.views), 0)::bigint as views, coalesce(sum(d.link_opens), 0)::bigint as link_opens
    from owned o join public.meal_daily_statistics d on d.post_id = o.id
    where p_this_week is not true or d.day >= week_start
  )
  select a.views, a.link_opens,
    (select count(*) from owned o join public.post_likes l on l.post_id = o.id
     where l.user_id <> viewer and (p_this_week is not true or l.created_at >= since)),
    (select count(*) from owned o join public.post_replies r on r.post_id = o.id
     where r.user_id <> viewer and (p_this_week is not true or r.created_at >= since)),
    (select count(*) from public.follows f where p_post_id is null and f.followee_id = viewer
     and f.status = 'accepted' and (p_this_week is not true or f.accepted_at >= since))
  from activity a;
end
$$;
revoke all on function public.read_meal_statistics(uuid,boolean) from public, anon, authenticated;
grant execute on function public.read_meal_statistics(uuid,boolean) to authenticated;

commit;
