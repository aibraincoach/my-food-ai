-- #2019: a shared meal is seen, liked and answered at once; its numbers follow. Three questions, each answered in one place:
--   meal_open     may this meal be seen at all (deleted, or taken down by us)? Who it is shared with stays with each reader.
--   photo_open    may this photo be sent? Its own safety check passed, or we released it.
--   meal_numbers  what other people may know about the numbers. Never the question or the error behind it.
-- Apply after the app that can show a meal without numbers is live.
begin;
set local lock_timeout='5s';

-- The rule as other people see it, as views: a list checks all its rows at once instead of calling a function for each.
create view public.shown_meals with(security_barrier=false) as
 select p.id from public.posts p where p.deleted_at is null
  and not exists(select 1 from public.photo_screen_decisions d where d.post_id=p.id and d.action='remove');
create view public.shown_photos with(security_barrier=false) as
 select m.id,m.post_id from public.post_media m where m.kind='photo'
  and not exists(select 1 from public.post_photo_screens s where s.media_id=m.id
   and (s.source_sha256 is null or (s.verdict<>'none' and not s.released)));
revoke all on public.shown_meals,public.shown_photos from public,anon,authenticated,service_role;
-- The same for one meal or photo, where its owner and our owner account see more.
create function public.meal_open(p_post uuid,p_actor uuid default null) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.shown_meals v where v.id=p_post)
  or p_actor is not null and exists(select 1 from public.posts p where p.id=p_post and p.deleted_at is null
   and (p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')))
$$;
create function public.photo_open(p_media uuid,p_actor uuid default null) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.shown_photos v join public.shown_meals w on w.id=v.post_id where v.id=p_media)
  or p_actor is not null and exists(select 1 from public.post_media m join public.posts p on p.id=m.post_id
   where m.id=p_media and m.kind='photo' and p.deleted_at is null
   and (p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')))
$$;
-- A frame in the photo's size while its check still runs. A refused photo has no frame.
create function public.photo_waits(p_media uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.post_photo_screens s join public.posts p on p.id=s.post_id
  where s.media_id=p_media and s.verdict='pending' and not s.released and p.status in('queued','processing'))
$$;
create function public.meal_numbers(p_post uuid,p_status text) returns text
language sql stable security definer set search_path=public,pg_temp as $$
 select case when p_status='ready' then 'ready'
  when exists(select 1 from public.post_items i where i.post_id=p_post and i.superseded_at is null)
   then case when p_status in('queued','processing') then 'updating' else 'ready' end
  when p_status in('queued','processing') then 'coming' else 'none' end
$$;
revoke all on function public.meal_open(uuid,uuid),public.photo_open(uuid,uuid),public.photo_waits(uuid),public.meal_numbers(uuid,text) from public,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.can_view_post(p_post_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select auth.uid() is not null and exists(
    select 1 from public.posts p where p.id=p_post_id and p.deleted_at is null and public.meal_open(p.id,auth.uid())
      and (p.user_id=auth.uid() or p.visibility='everyone'
        or (p.visibility='followers' and exists(
          select 1 from public.follows f where f.follower_id=auth.uid()
            and f.followee_id=p.user_id and f.status='accepted')))
  )
$function$;

CREATE OR REPLACE FUNCTION public.read_photo_screen(p_post_id uuid, p_media_id uuid, p_actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select case when s.media_id is null then jsonb_build_object('mode','legacy')
  when p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')
   then jsonb_build_object('mode','inspect','generation',s.generation,'sha256',s.source_sha256)
  else jsonb_build_object('mode','screened','generation',s.generation,'sha256',s.source_sha256)end
 from public.post_media m join public.posts p on p.id=m.post_id
 left join public.post_photo_screens s on s.media_id=m.id
 where p.id=p_post_id and m.id=p_media_id and m.kind='photo' and p.deleted_at is null
 and (s.media_id is null or s.post_id=p.id)
 and public.photo_open(m.id,p_actor)
$function$;

CREATE OR REPLACE FUNCTION public.read_social_cards(p_post_id uuid DEFAULT NULL::uuid, p_before_eaten timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20, p_author_handle text DEFAULT NULL::text)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare authorized_ids uuid[]; filter_author uuid;
begin
  if public.joined_uid() is null then return;end if;
  if p_author_handle is not null then
    if p_post_id is not null then raise exception 'Choose a meal or an author' using errcode='22023';end if;
    filter_author:=public.resolve_social_handle(p_author_handle);if filter_author is null then return;end if;
  end if;
  if p_limit is null or p_limit<1 or p_limit>50
    or ((p_before_eaten is null)<>(p_before_id is null)) then
    raise exception 'Invalid social page' using errcode='22023';
  end if;
  select array_agg(page.id order by page.eaten_at desc,page.id desc)
    into authorized_ids from (
      select candidate.id,candidate.eaten_at from (
        select meal.id,meal.eaten_at from public.posts meal
          where p_post_id is not null and meal.id=p_post_id
            and meal.deleted_at is null
            and public.can_view_post(meal.id)
        union all
        select meal.id,meal.eaten_at from public.follows f
          join public.posts meal on meal.user_id=f.followee_id
          where p_post_id is null and f.follower_id=public.joined_uid() and f.status='accepted'
            and (p_author_handle is null or meal.user_id=filter_author)
            and meal.deleted_at is null
            and meal.visibility in('followers','everyone')
            and public.can_view_post(meal.id)
      )candidate
      where p_before_eaten is null
        or (candidate.eaten_at,candidate.id)<(p_before_eaten,p_before_id)
      order by candidate.eaten_at desc,candidate.id desc limit p_limit
    ) page;
  if authorized_ids is null then return;end if;
  if exists(select 1 from public.post_media m where m.post_id=any(authorized_ids)
    and m.kind='photo' and (m.photo_secret is null or m.photo_secret!~'^[a-f0-9]{32}$')) then
    raise exception 'Shared photo address unavailable' using errcode='22023';
  end if;
  return query select jsonb_build_object(
    'id',meal.id,'handle',author.handle,
    'avatar_url',case when author.avatar_media_id is null then null
      else '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
    'eaten_at',meal.eaten_at,'caption',meal.caption,'visibility',meal.visibility,
    'numbers',public.meal_numbers(meal.id,meal.status),
    'pending_photos',coalesce((select jsonb_agg(jsonb_build_object('width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=meal.id and m.kind='photo' and public.photo_waits(m.id) and not public.photo_open(m.id,auth.uid())),'[]'::jsonb),
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'url',case when meal.visibility='everyone' then '/p/'||m.id::text||'_'||m.photo_secret||'_v2_1080.webp'
        else '/api/social/photo/'||m.id::text||'_v2_1080.webp' end,
      'width',m.width,'height',m.height,'not_eaten',m.not_eaten
    )order by m.position,m.id)from public.post_media m
      where m.post_id=meal.id and m.kind='photo' and public.photo_open(m.id,public.joined_uid())),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',i.name,'source_ref',case when starts_with(n.source_ref,'unavailable:unknown_cocktail:') or n.source_ref='unavailable:wine_label_unreadable' or starts_with(n.source_ref,'unavailable:wine_label_unreadable:') then n.source_ref else null end,
      'resolution',case when n.resolution is null then null else jsonb_build_object(
        'name',n.resolution->'name','displayName',n.resolution->'displayName') end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'count_text',i.count_text,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,
      'fat_g',n.fat_g,'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients',coalesce((select jsonb_agg(jsonb_build_object(
        'nutrientId',nutrient->'nutrientId',
        'nutrientName',nutrient->'nutrientName',
        'unitName',nutrient->'unitName',
        'value',nutrient->'value'))from
        jsonb_array_elements(coalesce(n.micronutrients,'[]'::jsonb))nutrient
        where nutrient->>'nutrientId'='1051'),'[]'::jsonb)
    )order by i.created_at,i.id)from public.post_items i
      left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=meal.id and i.superseded_at is null),'[]'::jsonb)
  )from public.posts meal join public.profiles author on author.id=meal.user_id
    where meal.id=any(authorized_ids) order by meal.eaten_at desc,meal.id desc;
end $function$;

CREATE OR REPLACE FUNCTION public.read_public_meals(p_ids uuid[])
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_ids is null or cardinality(p_ids)>20 or array_position(p_ids,null) is not null then
    raise exception 'Invalid public meal page' using errcode='22023';
  end if;
  if exists(select 1 from public.posts p join public.post_media m on m.post_id=p.id
    where p.id=any(p_ids) and p.visibility='everyone'
      and p.deleted_at is null and public.meal_open(p.id,null) and m.kind='photo'
      and (m.photo_secret is null or m.photo_secret!~'^[a-f0-9]{32}$')) then
    raise exception 'Public photo address unavailable' using errcode='22023';
  end if;
  return query select jsonb_build_object(
    'id',meal.id,'share_code',meal.share_code,'handle',author.handle,
    'example',exists(select 1 from public.official_example_meals e where e.post_id=meal.id),
    'avatar_url',case when author.avatar_media_id is null then null
      else '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
    'eaten_at',meal.eaten_at,'caption',meal.caption,'visibility',meal.visibility,
    'numbers',public.meal_numbers(meal.id,meal.status),
    'pending_photos',coalesce((select jsonb_agg(jsonb_build_object('width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=meal.id and m.kind='photo' and public.photo_waits(m.id)),'[]'::jsonb),
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'url','/p/'||m.id::text||'_'||m.photo_secret||'_v2_1080.webp',
      'width',m.width,'height',m.height,'not_eaten',m.not_eaten,
      'credit',case when exists(select 1 from public.official_example_meals e where e.post_id=meal.id)then
       (select jsonb_build_object('author',c.author,'source_url',c.source_url,'licence',c.licence,'licence_url',c.licence_url)from public.official_example_photo_credits c where c.media_id=m.id)else null end
    )order by m.position,m.id)from public.post_media m
      where m.post_id=meal.id and m.kind='photo' and public.photo_open(m.id,null)),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',i.name,'source_ref',case when starts_with(n.source_ref,'unavailable:unknown_cocktail:') or n.source_ref='unavailable:wine_label_unreadable' or starts_with(n.source_ref,'unavailable:wine_label_unreadable:') then n.source_ref else null end,
      'resolution',case when n.resolution is null then null else jsonb_build_object(
        'name',n.resolution->'name','displayName',n.resolution->'displayName') end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'count_text',i.count_text,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,
      'fat_g',n.fat_g,'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients',coalesce((select jsonb_agg(jsonb_build_object(
        'nutrientId',nutrient->'nutrientId',
        'nutrientName',nutrient->'nutrientName',
        'unitName',nutrient->'unitName',
        'value',nutrient->'value'))from
        jsonb_array_elements(coalesce(n.micronutrients,'[]'::jsonb))nutrient
        where nutrient->>'nutrientId'='1051'),'[]'::jsonb)
    )order by i.created_at,i.id)from public.post_items i
      left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=meal.id and i.superseded_at is null),'[]'::jsonb)
  )from public.posts meal join public.profiles author on author.id=meal.user_id
    where meal.id=any(p_ids) and public.meal_open(meal.id,null) and meal.visibility='everyone' and meal.deleted_at is null
    and((not exists(select 1 from public.official_example_meals e where e.post_id=meal.id)and not exists(select 1 from public.official_example_accounts a where a.user_id=meal.user_id))or public.official_example_ready(meal.id))order by meal.eaten_at desc,meal.id desc;
end $function$;

CREATE OR REPLACE FUNCTION public.public_meal_ids(p_before_eaten timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 12, p_excluded_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(id uuid, eaten_at timestamp with time zone, has_more boolean, group_id uuid, member_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
begin
  if p_limit is null or p_limit < 1 or p_limit > 12
    or (p_before_eaten is null) <> (p_before_id is null)
    or cardinality(p_excluded_ids) > 12 or array_position(p_excluded_ids, null) is not null
    or (p_excluded_ids is null and p_before_eaten is not null)
  then
    raise exception 'Invalid public meal page' using errcode = '22023';
  end if;

  return query
  with eligible as materialized (
    select
      p.id,
      p.user_id,
      p.eaten_at,
      exists (select 1 from public.official_example_meals e where e.post_id = p.id) as example
    from public.posts p
    where exists(select 1 from public.shown_meals w where w.id=p.id)
      and p.visibility = 'everyone'
      and p.deleted_at is null
      and p.eaten_at <= now() + interval '5 minutes'
      and exists(select 1 from public.shown_photos m where m.post_id=p.id)
      and (
        (not exists (select 1 from public.official_example_meals e where e.post_id = p.id)
          and not exists (select 1 from public.official_example_accounts a where a.user_id = p.user_id))
        or public.official_example_ready(p.id)
      )
  ),
  group_sizes as (
    select group_id, count(*)::int as member_total
    from public.meal_group_posts
    group by group_id
    having count(*) >= 2
  ),
  eligible_group_counts as (
    select mgp.group_id, count(*)::int as eligible_total
    from public.meal_group_posts mgp
    join eligible e on e.id = mgp.post_id and not e.example
    group by mgp.group_id
  ),
  full_groups as (
    select g.group_id
    from group_sizes g
    join eligible_group_counts c on c.group_id = g.group_id and c.eligible_total = g.member_total
  ),
  anchors as (
    select distinct on (fg.group_id)
      fg.group_id,
      gp.post_id as anchor_id
    from full_groups fg
    join public.meal_group_posts gp on gp.group_id = fg.group_id
    order by fg.group_id, gp.position, gp.post_id
  ),
  member_arrays as (
    select
      gp.group_id,
      array_agg(gp.post_id order by gp.position, gp.post_id) as member_ids
    from public.meal_group_posts gp
    where gp.group_id in (select group_id from full_groups)
    group by gp.group_id
  ),
  card_rows as (
    select
      e.id,
      e.eaten_at,
      e.user_id,
      e.example,
      null::uuid as group_id,
      array[e.id]::uuid[] as member_ids
    from eligible e
    where not exists (
      select 1
      from public.meal_group_posts mgp
      join full_groups fg on fg.group_id = mgp.group_id
      where mgp.post_id = e.id
    )
    union all
    select
      e.id,
      e.eaten_at,
      e.user_id,
      e.example,
      a.group_id,
      ma.member_ids
    from eligible e
    join anchors a on a.anchor_id = e.id
    join member_arrays ma on ma.group_id = a.group_id
  ),
  cards as (
    select
      c.id,
      c.eaten_at,
      c.user_id,
      c.example,
      c.group_id,
      c.member_ids,
      row_number() over (partition by c.user_id order by c.eaten_at desc, c.id desc) as person_position
    from card_rows c
  ),
  real_page as (
    select c.id, c.eaten_at, c.group_id, c.member_ids, false as example
    from cards c
    where not c.example
      and (p_excluded_ids is not null or c.person_position <= 2)
      and (p_excluded_ids is null or not (c.id = any (p_excluded_ids)))
      and (p_before_eaten is null or (c.eaten_at, c.id) < (p_before_eaten, p_before_id))
    order by c.eaten_at desc, c.id desc
    limit p_limit
  ),
  example_page as (
    select c.id, c.eaten_at, c.group_id, c.member_ids, true as example
    from cards c
    where c.example and p_excluded_ids is null
    order by c.eaten_at desc, c.id desc
    limit greatest(p_limit - (select count(*)::integer from real_page), 0)
  ),
  selected as (
    select * from real_page
    union all
    select * from example_page
  ),
  more as (
    select exists (
      select 1
      from cards c
      where not c.example
        and not exists (select 1 from selected s where s.id = c.id)
        and (p_excluded_ids is null or not (c.id = any (p_excluded_ids)))
        and (p_before_eaten is null or (c.eaten_at, c.id) < (p_before_eaten, p_before_id))
    ) as present
  )
  select s.id, s.eaten_at, m.present, s.group_id, s.member_ids
  from selected s
  cross join more m
  order by s.example, s.eaten_at desc, s.id desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.read_profile_cards(p_author_handle text, p_before_eaten timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 21)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare author uuid:=public.resolve_social_handle(p_author_handle);viewer uuid:=public.joined_uid();
begin
  if p_limit is null or p_limit<1 or p_limit>50
    or ((p_before_eaten is null)<>(p_before_id is null)) then
    raise exception 'Invalid social page' using errcode='22023';
  end if;
  if author is null then return;end if;
  if exists(select 1 from public.follows f where f.follower_id=viewer
    and f.followee_id=author and f.status='accepted') then
    return query select * from public.read_social_cards(null,p_before_eaten,p_before_id,p_limit,p_author_handle);
    return;
  end if;
  -- The existing public projection applies photo admission and official-example policy.
  -- Limit the eligible output, so a filtered public candidate cannot end pagination early.
  return query select card.value
    from public.posts meal
    cross join lateral public.read_public_meals(array[meal.id]) as card(value)
    where meal.user_id=author and meal.deleted_at is null
      and meal.visibility='everyone'
      and (p_before_eaten is null or (meal.eaten_at,meal.id)<(p_before_eaten,p_before_id))
    order by meal.eaten_at desc,meal.id desc limit p_limit;
end $function$;

CREATE OR REPLACE FUNCTION public.discover_eligible_meals()
 RETURNS TABLE(id uuid, owner_id uuid, eaten_at timestamp with time zone, example boolean)
 LANGUAGE sql
 STABLE
AS $function$
 select p.id,p.user_id,p.eaten_at,a.user_id is not null
 from public.posts p
 left join public.official_example_accounts a on a.user_id=p.user_id
 where p.visibility='everyone' and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes' and p.user_id is distinct from auth.uid()
   and exists(select 1 from public.shown_meals w where w.id=p.id)
   and exists(select 1 from public.shown_photos m where m.post_id=p.id)
   and (case when a.user_id is not null then public.official_example_ready(p.id)
     else not exists(select 1 from public.official_example_meals e where e.post_id=p.id) end)
$function$;

CREATE OR REPLACE FUNCTION public.public_follow_suggestions(p_share_code text DEFAULT NULL::text)
 RETURNS SETOF jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare viewer uuid:=public.joined_uid(); sharer uuid; selected_ids uuid[];
begin
 if viewer is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_share_code is not null and p_share_code ~ '^[2-9A-HJ-NP-Za-km-z]{8}$' then
  select p.user_id into sharer from public.posts p where p.id=public.resolve_public_meal_share(p_share_code);
 end if;
 with candidates as (
  select p.id,p.user_id,p.eaten_at,row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc) as person_position
  from public.posts p where exists(select 1 from public.shown_meals w where w.id=p.id) and p.visibility='everyone' and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and p.eaten_at>=now()-interval '14 days' and p.user_id<>viewer
   and not exists(select 1 from public.official_example_accounts a where a.user_id=p.user_id)
   and exists(select 1 from public.shown_photos m where m.post_id=p.id)
   and not exists(select 1 from public.follows f where f.follower_id=viewer and f.followee_id=p.user_id)
 ), selected as (
  select c.id,c.eaten_at,c.user_id from candidates c where c.person_position=1
  order by (c.user_id=sharer) desc nulls last,c.eaten_at desc,c.id desc limit 6
 ) select coalesce(array_agg(s.id order by (s.user_id=sharer) desc nulls last,s.eaten_at desc,s.id desc),array[]::uuid[]) into selected_ids from selected s;
 return query select jsonb_build_object('handle',card->>'handle','avatar_url',card->'avatar_url','photo',card->'photos'->0,'last_eaten_at',card->>'eaten_at')
  from unnest(selected_ids)with ordinality selected(id,position)
  join public.read_public_meals(selected_ids)card on card->>'id'=selected.id::text
  where jsonb_array_length(card->'photos')>0 order by selected.position;
end $function$;

CREATE OR REPLACE FUNCTION public.resolve_meal_share(p_code text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.id from public.posts p where p.share_code=p_code
    and public.meal_open(p.id,auth.uid()) and p.deleted_at is null
    and (p.visibility='everyone' or public.can_view_post(p.id))
$function$;

CREATE OR REPLACE FUNCTION public.resolve_public_meal_share(p_code text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select p.id from public.posts p where p.id=public.resolve_meal_share(p_code)
  and public.meal_open(p.id,null) and p.visibility='everyone' and p.deleted_at is null
$function$;

CREATE OR REPLACE FUNCTION public.meal_share_details(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object('code',p.share_code,'visibility',p.visibility,'owner',p.user_id=auth.uid(),'caption',p.caption,
    'caption_no_name',public.hide_shared_handle(p.caption,coalesce(pr.handle,'')),
    'food_names',coalesce((select jsonb_agg(x.name)from(select i.name from public.current_post_items i where i.post_id=p.id order by i.created_at,i.id limit 200)x),'[]'::jsonb),
    'food_names_no_name',coalesce((select jsonb_agg(public.hide_shared_handle(x.name,coalesce(pr.handle,'')))from(select i.name from public.current_post_items i where i.post_id=p.id order by i.created_at,i.id limit 200)x),'[]'::jsonb),
    'has_photo',first_photo.id is not null,
    'photo_url',case when p.user_id=auth.uid() and first_photo.id is not null then
      '/api/social/photo/'||first_photo.id::text||'_v2_1080.webp' end)
  from public.posts p left join public.profiles pr on pr.id=p.user_id
  left join lateral (
    select m.id from public.post_media m where m.post_id=p.id and m.kind='photo' and public.photo_open(m.id,auth.uid()) order by m.position,m.id limit 1
  ) first_photo on true
  where p.id=p_id
    and p.deleted_at is null and public.can_view_post(p.id)
$function$;

CREATE OR REPLACE FUNCTION public.replace_meal_share_link(p_post_id uuid, p_user_id uuid, p_sha256 text, p_ciphertext text, p_key_version text, p_show_name boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if public.is_anonymous_user(p_user_id)then raise exception 'Join before sharing a meal' using errcode='42501';end if;
  if p_user_id is null or p_show_name is null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
    or p_ciphertext is null or p_ciphertext !~ '^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$'
    or p_key_version is null or p_key_version !~ '^v[1-9][0-9]{0,3}$' then
    raise exception 'Invalid share link' using errcode='22023';
  end if;
  perform 1 from public.posts where id=p_post_id and user_id=p_user_id
    and deleted_at is null for update;
  if not found then return false;end if;
  insert into public.meal_share_links(post_id,secret_sha256,encrypted_secret,cipher_key_version,show_name)
    values(p_post_id,p_sha256,p_ciphertext,p_key_version,p_show_name)
    on conflict(post_id)do update set secret_sha256=excluded.secret_sha256,
      encrypted_secret=excluded.encrypted_secret,cipher_key_version=excluded.cipher_key_version,
      show_name=excluded.show_name,enabled=true,replaced_at=now();
  return true;
end $function$;

CREATE OR REPLACE FUNCTION public.read_meal_share_link(p_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare result jsonb;
begin
  select jsonb_build_object(
    'id',p.id,'caption',case when l.show_name then p.caption else public.hide_shared_handle(p.caption,author.handle) end,'eaten_at',p.eaten_at,
    'show_name',l.show_name,
    'numbers',public.meal_numbers(p.id,p.status),
    'pending_photos',coalesce((select jsonb_agg(jsonb_build_object('width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=p.id and m.kind='photo' and public.photo_waits(m.id)),'[]'::jsonb),
    'handle',case when l.show_name then author.handle else null end,
    'avatar_url',case when l.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'post_id',m.post_id,'width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=p.id and m.kind='photo' and public.photo_open(m.id,null)),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',case when l.show_name then i.name else public.hide_shared_handle(i.name,author.handle) end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,
      'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients','[]'::jsonb,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'count_text',i.count_text
    )order by i.created_at,i.id)from public.post_items i left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=p.id and i.superseded_at is null),'[]'::jsonb)
  ) into result
  from public.meal_share_links l join public.posts p on p.id=l.post_id
    join public.profiles author on author.id=p.user_id
    where public.meal_open(p.id,null) and l.secret_sha256=p_sha256 and l.enabled and p.deleted_at is null;
  if result is not null then return result; end if;

  select jsonb_build_object(
    'id',first_post.id,
    'caption',case when gl.show_name then coalesce(first_caption.caption,first_post.caption)
      else public.hide_shared_handle(coalesce(first_caption.caption,first_post.caption),author.handle) end,
    'eaten_at',first_post.eaten_at,
    'show_name',gl.show_name,
    'numbers',(select case when bool_or(x.word='coming') then 'coming' when bool_or(x.word='none') then 'none' when bool_or(x.word='updating') then 'updating' else 'ready' end
      from (select public.meal_numbers(p.id,p.status) as word from public.meal_group_posts gp join public.posts p on p.id=gp.post_id where gp.group_id=g.id) x),
    'pending_photos',coalesce((select jsonb_agg(jsonb_build_object('width',m.width,'height',m.height)order by gp.position,m.position,m.id)
      from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo' and public.photo_waits(m.id) where gp.group_id=g.id),'[]'::jsonb),
    'handle',case when gl.show_name then author.handle else null end,
    'avatar_url',case when gl.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'post_id',m.post_id,'width',m.width,'height',m.height)order by gp.position,m.position,m.id)
      from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo' and public.photo_open(m.id,null)
      where gp.group_id=g.id),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',case when gl.show_name then i.name else public.hide_shared_handle(i.name,author.handle) end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,
      'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients','[]'::jsonb,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'count_text',i.count_text
    )order by gp.position,i.created_at,i.id)from public.meal_group_posts gp
      join public.post_items i on i.post_id=gp.post_id and i.superseded_at is null
      left join public.item_nutrition n on n.post_item_id=i.id
      where gp.group_id=g.id),'[]'::jsonb)
  ) into result
  from public.meal_group_share_links gl join public.meal_groups g on g.id=gl.group_id
    join public.profiles author on author.id=g.user_id
    join lateral (select p.* from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
      where gp.group_id=g.id order by gp.position,gp.post_id limit 1) first_post on true
    left join lateral (select p.caption from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
      where gp.group_id=g.id and btrim(coalesce(p.caption,''))<>'' order by gp.position,gp.post_id limit 1) first_caption on true
    where gl.secret_sha256=p_sha256 and gl.enabled
      and (select count(*) from public.meal_group_posts m where m.group_id=g.id) between 2 and public.meal_group_max_members()
      and (select bool_and(p.deleted_at is null and public.meal_open(p.id,null))
        from public.meal_group_posts m join public.posts p on p.id=m.post_id where m.group_id=g.id)
      and (select count(*) from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo' where gp.group_id=g.id)
        <= public.meal_group_max_members()
      and (select count(*) from public.meal_group_posts gp join public.post_items i on i.post_id=gp.post_id and i.superseded_at is null where gp.group_id=g.id) <= 2000;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION public.issue_share_attribution_token(p_sharer uuid, p_hash text, p_kind text, p_target uuid, p_private boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '1s'
AS $function$
declare link_hash text;bucket timestamptz:=date_trunc('hour',clock_timestamp());used integer;
begin
 if p_hash is null or p_hash!~'^[a-f0-9]{64}$'or p_kind not in('meal','profile')or p_kind is null or p_private is null or p_target is null then raise exception 'Invalid attribution input'using errcode='22023';end if;
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_sharer and not u.is_anonymous and p.handle is not null)then return 'missing';end if;
 if p_kind='meal' then
  if p_private then
   select l.secret_sha256 into link_hash from public.posts p join public.meal_share_links l on l.post_id=p.id
    where p.id=p_target and p.user_id=p_sharer and p.deleted_at is null and l.enabled;
   if not found then return 'missing';end if;
  elsif not exists(select 1 from public.posts where id=p_target and visibility='everyone'and deleted_at is null)then return 'missing';end if;
 elsif p_private or not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=p_target and p.handle is not null and not u.is_anonymous)then return 'missing';end if;
 perform pg_advisory_xact_lock(hashtextextended('share-attribution:'||p_sharer::text,0));
 select case when hour=bucket then hits else 0 end into used from public.share_token_issuance where sharer_id=p_sharer;
 if coalesce(used,0)>=60 then return 'limited';end if;
 insert into public.share_token_issuance(sharer_id,hour,hits)values(p_sharer,bucket,1)
 on conflict(sharer_id)do update set hour=bucket,hits=case when public.share_token_issuance.hour=bucket then public.share_token_issuance.hits+1 else 1 end;
 insert into public.share_tokens(hash,sharer_id,target_kind,target_id,target_private,link_sha256)values(p_hash,p_sharer,p_kind,p_target,p_private,link_hash);
 return 'issued';
end$function$;

CREATE OR REPLACE FUNCTION public.capture_share_attribution(p_viewer uuid, p_hash text, p_private_hash text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '1s'
AS $function$
declare token public.share_tokens;inserted integer;
begin
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_viewer and not u.is_anonymous and p.handle is not null)then return 'pending';end if;
 select * into token from public.share_tokens where hash=p_hash and created_at>statement_timestamp()-interval '720 hours';
 if not found or token.sharer_id=p_viewer then return 'ignored';end if;
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=token.sharer_id and not u.is_anonymous and p.handle is not null)then return 'ignored';end if;
 if public.is_official_example_account(token.sharer_id)then return 'ignored';end if;
 if token.target_private then
  if p_private_hash is distinct from token.link_sha256 or not exists(select 1 from public.meal_share_links l join public.posts p on p.id=l.post_id where p.id=token.target_id and p.user_id=token.sharer_id and p.deleted_at is null and l.enabled and l.show_name and l.secret_sha256=token.link_sha256)then return 'ignored';end if;
 else
  if p_private_hash is not null or not exists(select 1 from public.posts where user_id=token.sharer_id and visibility='everyone'and deleted_at is null)then return 'ignored';end if;
  if token.target_kind='meal'and not exists(select 1 from public.posts where id=token.target_id and visibility='everyone'and deleted_at is null)then return 'ignored';end if;
  if token.target_kind='profile'and not exists(select 1 from public.profiles where id=token.target_id and handle is not null)then return 'ignored';end if;
 end if;
 insert into public.share_attributions(new_user_id,sharer_id,token_hash,target_kind,target_id,target_private,link_sha256)
 values(p_viewer,token.sharer_id,token.hash,token.target_kind,token.target_id,token.target_private,token.link_sha256)
 on conflict(new_user_id)do nothing;
 get diagnostics inserted=row_count;

 perform pg_advisory_xact_lock(hashtextextended('share-follow:'||p_viewer::text||':'||token.sharer_id::text,0));
 if not exists(
  select 1 from public.share_follow_opt_outs
  where follower_id=p_viewer and followee_id=token.sharer_id
 ) then
  insert into public.follows(follower_id,followee_id,status)
  values(p_viewer,token.sharer_id,'pending')
  on conflict do nothing;
 end if;

 return case when inserted=1 then 'captured'else 'already'end;
end$function$;

CREATE OR REPLACE FUNCTION public.read_attributed_sharer(p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '1s'
AS $function$
declare a public.share_attributions;result jsonb;
begin
 if not exists(select 1 from auth.users u join public.profiles p on p.id=u.id where u.id=p_viewer and not u.is_anonymous and p.handle is not null)then return null;end if;
 select * into a from public.share_attributions where new_user_id=p_viewer;
 if not found or a.sharer_id=p_viewer or exists(select 1 from public.follows where follower_id=p_viewer and followee_id=a.sharer_id)then return null;end if;
 if a.target_private then
  -- Show-my-name OFF is stronger than incidental public activity elsewhere.
  if not exists(select 1 from public.meal_share_links l join public.posts p on p.id=l.post_id where p.id=a.target_id and p.user_id=a.sharer_id and p.deleted_at is null and l.enabled and l.show_name and l.secret_sha256=a.link_sha256)then return null;end if;
 else
  if not exists(select 1 from public.posts where user_id=a.sharer_id and visibility='everyone'and deleted_at is null)then return null;end if;
  if a.target_kind='meal'and not exists(select 1 from public.posts where id=a.target_id and visibility='everyone'and deleted_at is null)then return null;end if;
  if a.target_kind='profile'and not exists(select 1 from public.profiles p join auth.users u on u.id=p.id where p.id=a.target_id and p.handle is not null and not u.is_anonymous)then return null;end if;
 end if;
 select jsonb_build_object('id',p.id,'handle',p.handle,'avatar_url',case when p.avatar_media_id is null then null else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp'end,'shared_link',true)into result
 from public.profiles p join auth.users u on u.id=p.id where p.id=a.sharer_id and p.handle is not null and not u.is_anonymous;
 return result;
end$function$;

CREATE OR REPLACE FUNCTION public.public_meal_group_links(p_post_ids uuid[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select case
  when p_post_ids is null or cardinality(p_post_ids) < 1 or cardinality(p_post_ids) > public.meal_group_max_members()
   then '[]'::jsonb
  else coalesce((
   select jsonb_agg(jsonb_build_object('group_id', g.group_id, 'post_id', g.post_id, 'position', g.position) order by g.group_id, g.position)
    from public.meal_group_posts g
    where g.group_id in (select distinct gp.group_id from public.meal_group_posts gp where gp.post_id = any (p_post_ids))
     and (select count(*) from public.meal_group_posts m where m.group_id = g.group_id) >= 2
     and (select bool_and(coalesce(p.deleted_at is null and public.meal_open(p.id, auth.uid()) and (
          p.visibility = 'everyone' or p.user_id = auth.uid()
          or (auth.uid() is not null and p.visibility = 'followers' and exists(
            select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p.user_id and f.status = 'accepted'))), false))
         from public.meal_group_posts m join public.posts p on p.id = m.post_id where m.group_id = g.group_id)
  ), '[]'::jsonb)
 end;
$function$;

CREATE OR REPLACE FUNCTION public.social_counts(p_handle text)
 RETURNS TABLE(followers bigint, following bigint, meals bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare person uuid; follows_person boolean;
begin
  if public.joined_uid() is null then return;end if;
  person:=public.resolve_social_handle(p_handle);
  if person is null then return;end if;
  -- can_view_post's rule, with the follow read once: one call per meal took 0.2 s for 1,000 meals.
  follows_person:=exists(select 1 from public.follows f where f.follower_id=auth.uid() and f.followee_id=person and f.status='accepted');
  return query select
    (select count(*) from public.follows f where f.followee_id=person and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=person and f.status='accepted'),
    (select count(*) from public.posts meal where meal.user_id=person and meal.deleted_at is null
      and (person=auth.uid() or ((meal.visibility='everyone' or (meal.visibility='followers' and follows_person))
        and public.meal_open(meal.id,auth.uid()))));
end $function$;

CREATE OR REPLACE FUNCTION public.read_public_profile_person(p_handle text)
 RETURNS TABLE(handle text, avatar_url text, followers bigint, following bigint, meals bigint, follow_state text, display_name text, example boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.handle,case when p.avatar_media_id is null then null
    else '/a/'||p.avatar_media_id::text||'_'||p.avatar_secret||'.webp' end,
    (select count(*) from public.follows f where f.followee_id=p.id and f.status='accepted'),
    (select count(*) from public.follows f where f.follower_id=p.id and f.status='accepted'),
    (select count(*) from public.posts m where m.user_id=p.id
      and m.deleted_at is null and m.visibility='everyone' and public.meal_open(m.id,null)),
    null::text,p.display_name,public.is_official_example_account(p.id)
  from public.profiles p where p.id=public.resolve_social_handle(p_handle)
$function$;

CREATE OR REPLACE FUNCTION public.map_public_areas(p_min_lat double precision, p_min_lng double precision, p_max_lat double precision, p_max_lng double precision)
 RETURNS TABLE(area_id text, center_lat double precision, center_lng double precision, meal_count integer, meal_ids uuid[])
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
 if p_min_lat is null or p_min_lng is null or p_max_lat is null or p_max_lng is null
  or p_min_lat < -90 or p_max_lat > 90 or p_min_lng < -180 or p_max_lng > 180
  or p_min_lat >= p_max_lat or p_min_lng >= p_max_lng
  or p_max_lat - p_min_lat > 20 or p_max_lng - p_min_lng > 20 then
  raise exception 'Invalid map bounds' using errcode='22023';
 end if;
 return query
 with eligible as (
  select p.id, p.user_id, p.eaten_at, l.lat, l.lng,
    public.map_area_id(l.lat,l.lng) as area_id
  from public.posts p
  join public.post_locations l on l.post_id=p.id
  where p.visibility='everyone' and p.deleted_at is null
    and p.eaten_at <= now() + interval '5 minutes'
    and p.show_on_map
    and public.meal_open(p.id,null)
    and l.lat between p_min_lat-0.01 and p_max_lat+0.01
    and l.lng between p_min_lng-0.01 and p_max_lng+0.01
    -- #1592 adds one clause here: meals within the same-place distance of any
    -- of the poster's saved places are excluded.
 ), grouped as (
  select e.area_id, count(*)::integer as meal_count,
    count(distinct e.user_id)::integer as people_count,
    min(e.lat) as sample_lat, min(e.lng) as sample_lng,
    array_agg(e.id order by e.eaten_at desc, e.id desc) as ids
  from eligible e
  group by e.area_id
  having count(distinct e.user_id) >= 2
 )
 select g.area_id, c.lat, c.lng, g.meal_count, g.ids
 from grouped g
 cross join lateral public.map_area_center(g.sample_lat,g.sample_lng) c
 where c.lat between p_min_lat and p_max_lat and c.lng between p_min_lng and p_max_lng
 order by g.meal_count desc, g.area_id
 limit 200;
end $function$;

CREATE OR REPLACE FUNCTION public.set_post_show_on_map(p_post_id uuid, p_show_on_map boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare target public.posts;
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_show_on_map is null then raise exception 'Invalid map setting' using errcode='22023'; end if;
 select * into target from public.posts
   where id=p_post_id and user_id=auth.uid() and deleted_at is null for update;
 if not found then raise exception 'Post not found' using errcode='42501'; end if;
 if p_show_on_map then
  if target.visibility<>'everyone' then
   raise exception 'Only public meals can be on the map' using errcode='22023';
  end if;
  if not exists(select 1 from public.post_locations where post_id=target.id) then
   raise exception 'Save location is required for the map' using errcode='22023';
  end if;
 end if;
 update public.posts set show_on_map=p_show_on_map where id=target.id;
 return p_show_on_map;
end $function$;

-- A photo named beside something else (a person's three previews, the photo a reply is about) follows the same rule.
CREATE OR REPLACE FUNCTION public.discover_people(p_before_eaten timestamp with time zone, p_before_id uuid, p_limit integer DEFAULT 12)
 RETURNS TABLE(last_post_id uuid, last_eaten_at timestamp with time zone, handle text, avatar_url text, meal_count bigint, photos text[], follow_state text, example boolean, has_more boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare viewer uuid:=public.joined_uid();
begin
 if p_limit is null or p_limit not between 1 and 12 or
    (p_before_eaten is null)<>(p_before_id is null) then
   raise exception 'Invalid Discover people page' using errcode='22023';
 end if;
 return query
 with eligible as materialized (
   select c.* from public.discover_eligible_meals() c
   where not exists(select 1 from public.follows f where f.follower_id=viewer
     and f.followee_id=c.owner_id and f.status='accepted')
 ), newest as (
   select distinct on(e.owner_id) e.owner_id,e.id,e.eaten_at,e.example,
     count(*)over(partition by e.owner_id) as total
   from eligible e order by e.owner_id,e.eaten_at desc,e.id desc
 ), page as materialized (
   select n.* from newest n join public.profiles author on author.id=n.owner_id
   where author.handle is not null and (p_before_id is null or (n.eaten_at,n.id)<(p_before_eaten,p_before_id))
   order by n.eaten_at desc,n.id desc limit p_limit+1
 )
 select p.id,p.eaten_at,author.handle,
   case when author.avatar_media_id is not null and author.avatar_secret is not null
     then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
   p.total,
   array(
     select '/p/'||m.id::text||'_'||m.photo_secret||'_v2_320.webp'
     from eligible e
     cross join lateral (
       select photo.id,photo.photo_secret from public.post_media photo join public.shown_photos shown on shown.id=photo.id
       where photo.post_id=e.id and photo.kind='photo' and photo.photo_secret~'^[a-f0-9]{32}$'
       order by photo.position,photo.id limit 1
     ) m
     where e.owner_id=p.owner_id order by e.eaten_at desc,e.id desc limit 3
   ),
   case when p.example then null else f.status::text end,p.example,(select count(*)>p_limit from page)
 from page p
 join public.profiles author on author.id=p.owner_id
 left join public.follows f on f.follower_id=viewer and f.followee_id=p.owner_id
 order by p.eaten_at desc,p.id desc limit p_limit;
end $function$;

CREATE OR REPLACE FUNCTION public.read_meal_replies(p_post_id uuid, p_after_at timestamp with time zone, p_after_id uuid, p_limit integer)
 RETURNS TABLE(id uuid, handle text, body text, created_at timestamp with time zone, can_delete boolean, media_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_limit is null or p_limit not between 1 and 51 or (p_after_at is null)<>(p_after_id is null) then
  raise exception 'Invalid comment page' using errcode='22023';
 end if;
 return query select r.id,profile.handle,r.body,r.created_at,(r.user_id=actor or p.user_id=actor),(select m.id from public.post_media m where m.id=r.media_id and public.photo_open(m.id,actor) and public.can_view_post(m.post_id))
 from public.post_replies r join public.posts p on p.id=r.post_id
 join public.profiles profile on profile.id=r.user_id
 where r.post_id=p_post_id
   and (p_after_at is null or (r.created_at,r.id)>(p_after_at,p_after_id))
 order by r.created_at,r.id limit p_limit;
end $function$;

CREATE OR REPLACE FUNCTION public.read_meal_reply_media_ids(p_post_id uuid)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare actor uuid:=public.joined_uid();
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 return query select distinct r.media_id from public.post_replies r
  where r.post_id=p_post_id and exists(select m.id from public.post_media m where m.id=r.media_id and public.photo_open(m.id,actor) and public.can_view_post(m.post_id));
end $function$;

CREATE OR REPLACE FUNCTION public.add_meal_reply(p_post_id uuid, p_body text, p_media_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare actor uuid:=public.joined_uid(); reply uuid;
begin
 if actor is null or not public.can_view_post(p_post_id) then
  raise exception 'Meal unavailable' using errcode='42501';
 end if;
 if p_body is null or char_length(p_body) not between 1 and 1000 or p_body !~ '[^[:space:]]' then
  raise exception 'Invalid comment' using errcode='22023';
 end if;
 if p_media_id is not null and not exists(
  select 1 from public.post_media m where m.id=p_media_id and m.kind='photo' and public.photo_open(m.id,actor) and public.can_view_post(m.post_id)
   and m.post_id in (select mgp.post_id from public.meal_group_posts mgp where mgp.group_id in (
    select gp.group_id from public.meal_group_posts gp where gp.post_id=p_post_id
   ) union select p_post_id)
 ) then raise exception 'Invalid photo' using errcode='22023'; end if;
 if not public.user_hit(actor,'social_write') then
  raise exception 'Too many social writes' using errcode='PT429';
 end if;
 insert into public.post_replies(post_id,user_id,body,media_id) values(p_post_id,actor,p_body,p_media_id) returning id into reply;
 return reply;
end $function$;

CREATE OR REPLACE FUNCTION public.owner_mcp_get_feed(p_actor uuid, p_token uuid, p_tool text, p_target uuid, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare content jsonb; filtered jsonb := '[]'::jsonb; fetch_lim int;
  p jsonb; pid uuid; gid uuid; members uuid[]; merged_items jsonb; merged_photos jsonb; caption text; ord int;
begin
 perform public.owner_mcp_set_context(p_actor,p_token,p_tool);
 if p_limit is null or p_limit<1 or p_limit>50 then raise exception 'Unavailable'using errcode='22023';end if;
 fetch_lim:=least(greatest(p_limit*4,20),50);
 content:=public.admin_read_content(p_actor,'feed',p_target,null,p_before,p_before_id,fetch_lim);
 for p, ord in
  select post_el, rep_ord::int from (
   select elem as post_el, row_number() over () as rep_ord from jsonb_array_elements(coalesce(content->'posts','[]'::jsonb)) elem
   where not exists (
    select 1 from public.meal_group_posts self
     join public.meal_group_posts earlier on earlier.group_id=self.group_id
       and (earlier.position,earlier.post_id)<(self.position,self.post_id)
     join public.posts ep on ep.id=earlier.post_id
    where self.post_id=(elem->>'id')::uuid
     and public.meal_open(ep.id, p_actor)
   )
   limit p_limit + 1
  ) reps
 loop
  pid := (p->>'id')::uuid;
  select gp.group_id into gid from public.meal_group_posts gp where gp.post_id = pid;
  if gid is not null then
   select array_agg(gp.post_id order by gp.position,gp.post_id) into members from public.meal_group_posts gp
   where gp.group_id = gid and public.meal_open(gp.post_id, p_actor);
   with member_content as (
    select u.ord, public.admin_post_content(u.member_id) as body
     from unnest(members) with ordinality as u(member_id, ord)
     where public.meal_open(u.member_id, p_actor)
   )
   select
    coalesce((select jsonb_agg(i order by meal_ord, item_ix) from (
      select mc.ord as meal_ord, row_number() over (partition by mc.ord) as item_ix, x.i as i
       from member_content mc
       cross join lateral jsonb_array_elements(coalesce(mc.body->'items', '[]'::jsonb)) x(i)
     ) s), '[]'::jsonb),
    coalesce((select jsonb_agg(ph order by meal_ord, photo_ix) from (
      select mc.ord as meal_ord, row_number() over (partition by mc.ord) as photo_ix, x.ph as ph
       from member_content mc
       cross join lateral jsonb_array_elements(coalesce(mc.body->'photos', '[]'::jsonb)) x(ph)
     ) s), '[]'::jsonb)
   into merged_items, merged_photos;
   select po.caption into caption from public.posts po
    where po.id = any (members) and btrim(po.caption) <> '' and public.meal_open(po.id, p_actor)
    order by array_position(members, po.id) limit 1;
   p := p || jsonb_build_object('caption', coalesce(caption, p->>'caption'), 'items', merged_items, 'photos', merged_photos,
    'group', jsonb_build_object('id', gid, 'post_ids', to_jsonb(members)));
  end if;
  filtered := filtered || jsonb_build_array(p);
 end loop;
 return jsonb_build_object('person', content->'person', 'posts', coalesce(filtered, '[]'::jsonb));
end$function$;

CREATE OR REPLACE FUNCTION public.admin_read_content(p_actor uuid, p_surface text, p_target uuid DEFAULT NULL::uuid, p_post uuid DEFAULT NULL::uuid, p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 12, p_request_nonce uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare payload jsonb;begin
 if p_surface not in('person','feed','meal','comments')or p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_record_open(p_actor,p_target,p_surface,p_post,p_request_nonce);
 if p_surface in('meal','comments') and not public.photo_screen_allows(p_post,p_actor) then raise exception 'Unavailable' using errcode='42501';end if;
 if p_surface='comments'then
  select coalesce(jsonb_agg(to_jsonb(page)order by page.created_at desc,page.id desc),'[]')into payload from(
   select id,author,body,message,created_at,reverted_at from public.post_comments where post_id=p_post and(p_before is null or(created_at,id)<(p_before,p_before_id))order by created_at desc,id desc limit p_limit+1
  )page;
  return jsonb_build_object('comments',payload);
 elsif p_surface='meal'then return jsonb_build_object('posts',jsonb_build_array(public.admin_post_content(p_post)));
 end if;
 select coalesce(jsonb_agg(public.admin_post_content(page.id)order by page.eaten_at desc,page.id desc),'[]')into payload from(
  select p.id,p.eaten_at from public.posts p where p.deleted_at is null and public.photo_screen_allows(p.id,p_actor)
   and((p_surface='person'and p.user_id=p_target)or(p_surface='feed'and p.visibility in('everyone','followers')and exists(select 1 from public.follows f where f.follower_id=p_target and f.followee_id=p.user_id and f.status='accepted')))
   and(p_before is null or(p.eaten_at,p.id)<(p_before,p_before_id))order by p.eaten_at desc,p.id desc limit p_limit+1
 )page;
 return jsonb_build_object('person',(select jsonb_build_object('id',id,'handle',handle,'display_name',display_name,'email',case when p_surface='person'then(select email from auth.users where id=p_target)else null end)from public.profiles where id=p_target),'posts',payload,'facts',case when p_surface='person'then public.admin_console_person_facts(p_actor,p_target,array(select (entry->>'id')::uuid from jsonb_array_elements(payload)with ordinality as e(entry,n)where n<=12))else null end);
end$function$;

create index posts_public_shared_page_idx on public.posts using btree(eaten_at desc,id desc) where visibility='everyone' and deleted_at is null;
drop index public.posts_public_meal_page_idx;

notify pgrst,'reload schema';
commit;
