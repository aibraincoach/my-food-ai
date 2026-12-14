-- Round 56 (#1592): where a meal was eaten. A place is the owner's own name for
-- a point; nothing leaves the app and no address is looked up (PM rule).
-- Recheck number allocation against main and held/open PR migrations before release.
begin;

-- The one same-place rule. The prior matcher, the place matcher and the
-- "eaten here" count all call same_place; the radius is written only here.
create function public.place_distance_m(a_lat double precision,a_lng double precision,b_lat double precision,b_lng double precision)
returns double precision language sql immutable parallel safe set search_path=pg_catalog as $$
  select 6371000*2*asin(sqrt(least(1.0,power(sin(radians(b_lat-a_lat)/2),2)
    +cos(radians(a_lat))*cos(radians(b_lat))*power(sin(radians(b_lng-a_lng)/2),2))))
$$;
create function public.same_place(a_lat double precision,a_lng double precision,b_lat double precision,b_lng double precision)
returns boolean language sql immutable parallel safe set search_path=public,pg_catalog as $$
  select public.place_distance_m(a_lat,a_lng,b_lat,b_lng)<=150
$$;

-- The prior now gets the rule's answer instead of a distance to compare in
-- TypeScript, so there is no second threshold.
drop function public.meal_prior_candidates(uuid);
create function public.meal_prior_candidates(p_post_id uuid)
returns table(post_id uuid, text_score real, photo_score double precision, same_place boolean)
language sql stable security definer set search_path=public,extensions as $$
  select past.id,
    case when nullif(btrim(current.caption),'') is null then null else greatest(similarity(coalesce(current.caption,''),coalesce(past.caption,'')),
      similarity(coalesce(current.caption,''),coalesce((select string_agg(name,' ') from post_items where post_id=past.id and superseded_at is null),''))) end,
    case when cm.phash is null or pm.phash is null then null else 1-bit_count((cm.phash # pm.phash)::bit(64))/64.0 end,
    case when cl.post_id is null or pl.post_id is null then null else public.same_place(cl.lat,cl.lng,pl.lat,pl.lng) end
  from posts current join posts past on past.user_id=current.user_id and past.id<>current.id
  left join lateral (select phash from post_media where post_id=current.id order by position limit 1) cm on true
  left join lateral (select phash from post_media where post_id=past.id order by position limit 1) pm on true
  left join post_locations cl on cl.post_id=current.id
  left join post_locations pl on pl.post_id=past.id
  where current.id=p_post_id and past.status='ready' and past.created_at>=now()-interval '90 days';
$$;
revoke all on function public.meal_prior_candidates(uuid) from public,anon,authenticated;
grant execute on function public.meal_prior_candidates(uuid) to service_role;

create table public.owner_places(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- 40 characters as the app counts them (Array.from = code points = char_length).
  name text not null check(char_length(name) between 1 and 40 and name=btrim(name)),
  lat double precision not null check(lat between -90 and 90),
  lng double precision not null check(lng between -180 and 180),
  accuracy_m real check(accuracy_m>=0),
  created_at timestamptz not null default now());
create index owner_places_user_idx on public.owner_places(user_id);
-- Owner-only, and read-only to clients: every write goes through the functions below.
alter table public.owner_places enable row level security;
create policy owner_places_owner_select on public.owner_places for select using(user_id=auth.uid());
revoke insert,update,delete,truncate on public.owner_places from public,anon,authenticated;

alter table public.post_locations add column place_id uuid references public.owner_places(id) on delete set null;
create index post_locations_place_idx on public.post_locations(place_id) where place_id is not null;

-- A new location joins the owner's nearest saved place within the rule, so the
-- next meal at Home is already Home. Every writer goes through this trigger.
create function public.post_location_place() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.place_id is null then
    select p.id into new.place_id from public.owner_places p join public.posts o on o.id=new.post_id and o.user_id=p.user_id
      where public.same_place(p.lat,p.lng,new.lat,new.lng)
      order by public.place_distance_m(p.lat,p.lng,new.lat,new.lng),p.created_at limit 1;
  end if;
  return new;
end $$;
create trigger post_locations_place before insert on public.post_locations
  for each row execute function public.post_location_place();

-- "You have eaten N meals here": the owner's live meals whose point is the same place.
create function public.place_meal_count(p_place uuid) returns integer
language sql stable security definer set search_path=public,pg_temp as $$
  select count(*)::integer from public.owner_places p
    join public.posts m on m.user_id=p.user_id and m.deleted_at is null
    join public.post_locations l on l.post_id=m.id
  where p.id=p_place and p.user_id=auth.uid() and public.same_place(p.lat,p.lng,l.lat,l.lng)
$$;

-- The owner's places, for the picker, most used first.
create function public.my_places() returns table(id uuid,name text,meal_count integer)
language sql stable security definer set search_path=public,pg_temp as $$
  select p.id,p.name,public.place_meal_count(p.id) from public.owner_places p
  where p.user_id=auth.uid() order by 3 desc,p.name
$$;

-- The place of one of the owner's meals. Nothing for anyone else's meal.
create function public.meal_place(p_post uuid) returns table(place_id uuid,name text,meal_count integer,has_location boolean)
language sql stable security definer set search_path=public,pg_temp as $$
  select p.id,p.name,case when p.id is null then null else public.place_meal_count(p.id) end,l.post_id is not null
  from public.posts m left join public.post_locations l on l.post_id=m.id left join public.owner_places p on p.id=l.place_id
  where m.id=p_post and m.user_id=auth.uid() and m.deleted_at is null
$$;

create function public.owned_meal(p_post uuid) returns void
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.posts where id=p_post and user_id=auth.uid() and deleted_at is null) then
    raise exception 'Meal not found' using errcode='P0002';
  end if;
end $$;

-- Name this place: a new place at the meal's point, or at a point read just now
-- ("Where I am now"); the meal takes that point and the place.
create function public.save_meal_place(p_post uuid,p_name text,p_lat double precision default null,p_lng double precision default null,p_accuracy_m real default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare v_place uuid;v_lat double precision:=p_lat;v_lng double precision:=p_lng;v_accuracy real:=p_accuracy_m;
begin
  perform public.owned_meal(p_post);
  if (p_lat is null)<>(p_lng is null) then raise exception 'Point needs both coordinates' using errcode='22023';end if;
  if p_lat is null then
    select lat,lng,accuracy_m into v_lat,v_lng,v_accuracy from public.post_locations where post_id=p_post;
    if not found then raise exception 'Meal has no point' using errcode='22023';end if;
  end if;
  insert into public.owner_places(user_id,name,lat,lng,accuracy_m) values(auth.uid(),btrim(p_name),v_lat,v_lng,v_accuracy) returning id into v_place;
  insert into public.post_locations(post_id,lat,lng,accuracy_m,place_id) values(p_post,v_lat,v_lng,v_accuracy,v_place)
    on conflict(post_id) do update set lat=excluded.lat,lng=excluded.lng,accuracy_m=excluded.accuracy_m,place_id=excluded.place_id;
  return v_place;
end $$;

-- Move a meal to a saved place: one statement, so a failure changes nothing.
-- The meal takes the place's point (the board's call); counts follow the point.
create function public.move_meal_to_place(p_post uuid,p_place uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform public.owned_meal(p_post);
  insert into public.post_locations(post_id,lat,lng,accuracy_m,place_id)
    select p_post,p.lat,p.lng,p.accuracy_m,p.id from public.owner_places p where p.id=p_place and p.user_id=auth.uid()
    on conflict(post_id) do update set lat=excluded.lat,lng=excluded.lng,accuracy_m=excluded.accuracy_m,place_id=excluded.place_id;
  if not found then raise exception 'Place not found' using errcode='P0002';end if;
end $$;

-- Remove the place from a meal: the meal and its point stay; only the name goes.
create function public.unlink_meal_place(p_post uuid) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform public.owned_meal(p_post);
  update public.post_locations set place_id=null where post_id=p_post;
end $$;

-- Rename a place: every meal at that place shows the new name.
create function public.rename_place(p_place uuid,p_name text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  update public.owner_places set name=btrim(p_name) where id=p_place and user_id=auth.uid();
  if not found then raise exception 'Place not found' using errcode='P0002';end if;
end $$;

revoke all on function public.place_meal_count(uuid),public.my_places(),public.meal_place(uuid),public.owned_meal(uuid),
  public.save_meal_place(uuid,text,double precision,double precision,real),public.move_meal_to_place(uuid,uuid),
  public.unlink_meal_place(uuid),public.rename_place(uuid,text),public.post_location_place() from public,anon;
revoke all on function public.owned_meal(uuid),public.post_location_place() from authenticated;
grant execute on function public.my_places(),public.meal_place(uuid),public.place_meal_count(uuid),
  public.save_meal_place(uuid,text,double precision,double precision,real),public.move_meal_to_place(uuid,uuid),
  public.unlink_meal_place(uuid),public.rename_place(uuid,text) to authenticated;

notify pgrst,'reload schema';
commit;
