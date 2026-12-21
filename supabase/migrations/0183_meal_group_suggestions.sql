-- #1810 Part 2: suggestions, automatic joining, dismissal, settings and the
-- one-per-sitting notification. A sitting is a chain of the owner's ready
-- photo posts, each within 30 minutes of the one before and within 150 m, on
-- one calendar day in the owner's time zone, with the same audience and a place.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- Settings (PM, Dec 20): suggestions start on; notifications start off.
alter table public.profiles add column group_suggestions_enabled boolean not null default true;
alter table public.profiles add column group_notify boolean not null default false;

-- "Keep separate" is remembered for that sitting (anchored on its first photo).
create table public.meal_group_dismissals (
 user_id uuid not null references public.profiles(id) on delete cascade,
 anchor_post_id uuid not null references public.posts(id) on delete cascade,
 dismissed_at timestamptz not null default clock_timestamp(),
 primary key(user_id, anchor_post_id)
);
alter table public.meal_group_dismissals enable row level security;
revoke all on public.meal_group_dismissals from public,anon,authenticated;
grant select,insert,delete on public.meal_group_dismissals to service_role;

-- One open question per sitting; due_at is 30 minutes after the latest photo.
create table public.meal_group_questions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 anchor_post_id uuid not null references public.posts(id) on delete cascade,
 post_ids uuid[] not null,
 last_photo_at timestamptz not null,
 due_at timestamptz not null,
 sent_at timestamptz,
 answered_at timestamptz,
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(),
 unique(user_id, anchor_post_id)
);
alter table public.meal_group_questions enable row level security;
revoke all on public.meal_group_questions from public,anon,authenticated;
grant select,insert,update,delete on public.meal_group_questions to service_role;

-- Grouping any photo answers the sitting's question, so it is never notified later.
create or replace function public.meal_group_posts_answered() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 update public.meal_group_questions q
  set answered_at=coalesce(q.answered_at,clock_timestamp()),updated_at=clock_timestamp()
  where q.user_id=new.user_id and q.post_ids && array[new.post_id];
 return new;
end $$;
revoke all on function public.meal_group_posts_answered() from public,anon,authenticated;
create trigger meal_group_posts_answered after insert on public.meal_group_posts
 for each row execute function public.meal_group_posts_answered();

-- The chain of the owner's ready photo posts around p_post_id, in one sitting.
create or replace function public.meal_group_sitting(p_user_id uuid, p_post_id uuid, p_time_zone text)
returns uuid[] language plpgsql security definer set search_path=public,pg_temp as $$
declare cur record; prev_at timestamptz; prev_lat double precision; prev_lng double precision; chain uuid[]:=array[]::uuid[]; anchor uuid; target_anchor uuid; target uuid[]; vis text; day date; rows uuid[]; r record;
begin
 if p_time_zone is null or not exists(select 1 from pg_timezone_names where name=p_time_zone) then raise exception 'Invalid time zone' using errcode='22023'; end if;
 select p.id,p.visibility,(p.eaten_at at time zone p_time_zone)::date as day into cur
  from public.posts p where p.id=p_post_id and p.user_id=p_user_id and p.deleted_at is null and p.status='ready';
 if not found then return array[]::uuid[]; end if;
 vis:=cur.visibility; day:=cur.day;
 -- All of the owner's ready posts with a place on the same local day and audience, in time order.
 select coalesce(array_agg(x.id order by x.eaten_at, x.id),array[]::uuid[]) into rows from (
  select p.id,p.eaten_at from public.posts p join public.post_locations l on l.post_id=p.id
  where p.user_id=p_user_id and p.deleted_at is null and p.status='ready'
   and p.visibility=vis and (p.eaten_at at time zone p_time_zone)::date=day
 ) x;
 -- Split into chains: a gap over 30 minutes or over 150 m starts a new sitting.
 prev_at:=null; prev_lat:=null; prev_lng:=null; anchor:=null;
 for r in select p.id,p.eaten_at,l.lat,l.lng from public.posts p join public.post_locations l on l.post_id=p.id
  where p.id=any(rows) order by p.eaten_at,p.id loop
  if prev_at is null or (r.eaten_at-prev_at)>interval '30 minutes'
   or public.meal_group_distance_m(prev_lat,prev_lng,r.lat,r.lng)>public.meal_group_distance_metres() then
   chain:=array[r.id]; anchor:=r.id;
  else
   chain:=array_append(chain,r.id);
  end if;
  if r.id=p_post_id then target_anchor:=anchor; end if;
  -- Return the whole sitting around p_post_id, not only the prefix up to it.
  if target_anchor is not null and anchor=target_anchor then target:=chain; end if;
  prev_at:=r.eaten_at; prev_lat:=r.lat; prev_lng:=r.lng;
 end loop;
 return coalesce(target,array[]::uuid[]);
end $$;
revoke all on function public.meal_group_sitting(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.meal_group_sitting(uuid,uuid,text) to service_role;

-- After a photo post becomes ready: join the sitting's open group by itself,
-- or offer the question from the 3rd photo, or do nothing. Never asks again for
-- a dismissed sitting; switching suggestions off stops both.
create or replace function public.suggest_meal_group(p_post_id uuid, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); enabled boolean; notify_on boolean; chain uuid[]; anchor uuid; existing uuid; gid uuid; last_at timestamptz; n int;
begin
 if uid is null then
  -- The analyze worker calls this with the service role; derive the owner from the post.
  if auth.role()='service_role' then
   select p.user_id into uid from public.posts p where p.id=p_post_id and p.deleted_at is null and p.status='ready';
  end if;
 end if;
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 select p.group_suggestions_enabled,p.group_notify into enabled,notify_on from public.profiles p where p.id=uid;
 if enabled is not true then return jsonb_build_object('ok',true,'action','none'); end if;
 if not exists(select 1 from public.posts p join public.post_locations l on l.post_id=p.id where p.id=p_post_id and p.user_id=uid and p.deleted_at is null and p.status='ready') then
  return jsonb_build_object('ok',true,'action','none');
 end if;
 if exists(select 1 from public.meal_group_posts where post_id=p_post_id) then
  return jsonb_build_object('ok',true,'action','none');
 end if;
 chain:=public.meal_group_sitting(uid,p_post_id,p_time_zone);
 if coalesce(cardinality(chain),0)<2 then return jsonb_build_object('ok',true,'action','none'); end if;
 anchor:=chain[1];
 -- A group already open for this sitting takes the later photo by itself.
 select gp.group_id into existing from public.meal_group_posts gp where gp.post_id=any(chain) and gp.user_id=uid limit 1;
 if existing is not null then
  begin
   perform public.join_meal_group(existing,p_post_id,p_time_zone);
  exception when others then
   return jsonb_build_object('ok',true,'action','none');
  end;
  update public.meal_group_questions set answered_at=coalesce(answered_at,clock_timestamp()),updated_at=clock_timestamp() where user_id=uid and anchor_post_id=anchor;
  return jsonb_build_object('ok',true,'action','join','group_id',existing,'post_ids',(select jsonb_agg(gp.post_id order by gp.position) from public.meal_group_posts gp where gp.group_id=existing));
 end if;
 if coalesce(cardinality(chain),0)<3 then return jsonb_build_object('ok',true,'action','none'); end if;
 if exists(select 1 from public.meal_group_dismissals d where d.user_id=uid and d.anchor_post_id=anchor) then
  return jsonb_build_object('ok',true,'action','none');
 end if;
 select max(p.eaten_at) into last_at from public.posts p where p.id=any(chain);
 insert into public.meal_group_questions(user_id,anchor_post_id,post_ids,last_photo_at,due_at)
  values(uid,anchor,chain,last_at,last_at+interval '30 minutes')
  on conflict(user_id,anchor_post_id) do update set post_ids=excluded.post_ids,last_photo_at=excluded.last_photo_at,
   due_at=excluded.due_at,updated_at=clock_timestamp();
 return jsonb_build_object('ok',true,'action','suggest','anchor_post_id',anchor,'post_ids',to_jsonb(chain),'count',cardinality(chain));
end $$;
revoke all on function public.suggest_meal_group(uuid,text) from public,anon,authenticated;
grant execute on function public.suggest_meal_group(uuid,text) to authenticated,service_role;

-- "Keep separate": never ask again for this sitting.
create or replace function public.dismiss_meal_group_suggestion(p_anchor_post_id uuid) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if not exists(select 1 from public.posts where id=p_anchor_post_id and user_id=uid and deleted_at is null) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 insert into public.meal_group_dismissals(user_id,anchor_post_id) values(uid,p_anchor_post_id) on conflict do nothing;
 update public.meal_group_questions set answered_at=coalesce(answered_at,clock_timestamp()),updated_at=clock_timestamp()
  where user_id=uid and anchor_post_id=p_anchor_post_id;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.dismiss_meal_group_suggestion(uuid) from public,anon,authenticated;
grant execute on function public.dismiss_meal_group_suggestion(uuid) to authenticated,service_role;

-- The one-time question on an older day's page (how older meals can be grouped).
create or replace function public.day_meal_group_suggestion(p_day date, p_time_zone text default 'UTC') returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); enabled boolean; r record; chain uuid[]:=array[]::uuid[]; prev_at timestamptz; prev_lat double precision; prev_lng double precision; prev_vis text; anchor uuid; vis text; day date;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_day is null or p_time_zone is null or not exists(select 1 from pg_timezone_names where name=p_time_zone) then raise exception 'Invalid request' using errcode='22023'; end if;
 select p.group_suggestions_enabled into enabled from public.profiles p where p.id=uid;
 if enabled is not true then return jsonb_build_object('ok',true,'action','none'); end if;
 prev_at:=null; prev_lat:=null; prev_lng:=null; prev_vis:=null; anchor:=null; vis:=null; day:=null;
 for r in
  select p.id,p.eaten_at,p.visibility,(p.eaten_at at time zone p_time_zone)::date as d,l.lat,l.lng
   from public.posts p join public.post_locations l on l.post_id=p.id
   where p.user_id=uid and p.deleted_at is null and p.status='ready'
    and (p.eaten_at at time zone p_time_zone)::date=p_day
    and not exists(select 1 from public.meal_group_posts gp where gp.post_id=p.id)
   order by p.visibility, p.eaten_at, p.id
 loop
  if prev_at is null or r.visibility is distinct from prev_vis or r.eaten_at-prev_at>interval '30 minutes'
   or public.meal_group_distance_m(prev_lat,prev_lng,r.lat,r.lng)>public.meal_group_distance_metres() then
   if cardinality(chain)>=3 and not exists(select 1 from public.meal_group_dismissals d where d.user_id=uid and d.anchor_post_id=anchor) then
    return jsonb_build_object('ok',true,'action','suggest','anchor_post_id',anchor,'post_ids',to_jsonb(chain),'count',cardinality(chain));
   end if;
   chain:=array[r.id]; anchor:=r.id;
  else
   chain:=array_append(chain,r.id);
  end if;
  prev_at:=r.eaten_at; prev_lat:=r.lat; prev_lng:=r.lng; prev_vis:=r.visibility;
 end loop;
 if cardinality(chain)>=3 and not exists(select 1 from public.meal_group_dismissals d where d.user_id=uid and d.anchor_post_id=anchor) then
  return jsonb_build_object('ok',true,'action','suggest','anchor_post_id',anchor,'post_ids',to_jsonb(chain),'count',cardinality(chain));
 end if;
 return jsonb_build_object('ok',true,'action','none');
end $$;
revoke all on function public.day_meal_group_suggestion(date,text) from public,anon,authenticated;
grant execute on function public.day_meal_group_suggestion(date,text) to authenticated,service_role;

-- Answering the question ("Make one meal" or "Keep separate") closes it.
create or replace function public.answer_meal_group_question(p_anchor_post_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); changed boolean;
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 update public.meal_group_questions set answered_at=coalesce(answered_at,clock_timestamp()),updated_at=clock_timestamp()
  where user_id=uid and anchor_post_id=p_anchor_post_id returning true into changed;
 return coalesce(changed,false);
end $$;
revoke all on function public.answer_meal_group_question(uuid) from public,anon,authenticated;
grant execute on function public.answer_meal_group_question(uuid) to authenticated,service_role;

-- Due sitting notifications: one per sitting, 30 minutes after its last photo,
-- only while the question is unanswered, ungrouped, not dismissed, and the
-- person switched notifications on.
create or replace function public.due_meal_group_notifications(p_limit int default 20) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(row_to_json(q) order by q.due_at,q.id),'[]'::jsonb) from (
  select q.id,q.user_id,q.anchor_post_id,q.post_ids,q.last_photo_at,q.due_at
   from public.meal_group_questions q join public.profiles p on p.id=q.user_id
   where p.group_notify is true and q.sent_at is null and q.answered_at is null and q.due_at<=clock_timestamp()
    and q.created_at<=clock_timestamp()-interval '30 minutes'
    and cardinality(q.post_ids)>=3
    and not exists(select 1 from public.meal_group_posts gp where gp.post_id=any(q.post_ids))
    and not exists(select 1 from public.meal_group_dismissals d where d.user_id=q.user_id and d.anchor_post_id=q.anchor_post_id)
    and not exists(select 1 from public.posts x where x.id=any(q.post_ids) and (x.deleted_at is not null or x.status<>'ready'))
   order by q.due_at,q.id limit p_limit
 ) q
$$;
revoke all on function public.due_meal_group_notifications(int) from public,anon,authenticated;
grant execute on function public.due_meal_group_notifications(int) to service_role;

create or replace function public.mark_meal_group_notification_sent(p_id uuid) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare changed boolean;
begin
 update public.meal_group_questions set sent_at=clock_timestamp(),updated_at=clock_timestamp()
  where id=p_id and sent_at is null returning true into changed;
 return coalesce(changed,false);
end $$;
revoke all on function public.mark_meal_group_notification_sent(uuid) from public,anon,authenticated;
grant execute on function public.mark_meal_group_notification_sent(uuid) to service_role;

-- The two settings switches, owner-only, with the existing default-audience write.
create or replace function public.set_meal_group_settings(p_suggestions boolean, p_notify boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid();
begin
 if uid is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_suggestions is null or p_notify is null then raise exception 'Invalid settings' using errcode='22023'; end if;
 update public.profiles set group_suggestions_enabled=p_suggestions,group_notify=p_notify where id=uid;
 return found;
end $$;
revoke all on function public.set_meal_group_settings(boolean,boolean) from public,anon,authenticated;
grant execute on function public.set_meal_group_settings(boolean,boolean) to authenticated,service_role;

notify pgrst,'reload schema';
commit;
