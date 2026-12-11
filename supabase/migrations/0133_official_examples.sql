-- Round17c: server-curated examples are metadata, never invented nutrition.
begin;
set local lock_timeout='1s';set local statement_timeout='5s';
-- One canonical storage contract shared by CHECK and readiness. A URL parser
-- is not available in SQL: normalized/noncanonical forms are conservatively
-- rejected; the public TypeScript URL validator remains unchanged.
create function public.official_example_credit_valid(p_author text,p_source text,p_licence text,p_url text)returns boolean
language sql immutable set search_path=public,pg_temp as $$
 select coalesce(
 p_author is not null and btrim(p_author,U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')<>''
 and p_author!~('['||chr(1)||'-'||chr(31)||chr(127)||']')
 and (select coalesce(sum(case when ascii(c)>65535 then 2 else 1 end),0)from regexp_split_to_table(p_author,'')c)<=200
 and p_source is not null
 and p_source!~('['||chr(1)||'-'||chr(31)||chr(127)||']')
 and (select coalesce(sum(case when ascii(c)>65535 then 2 else 1 end),0)from regexp_split_to_table(p_source,'')c)<=2048
 and p_source~'^https://commons[.]wikimedia[.]org/wiki/File:[^[:space:]?#]+$'
 and position(chr(92)in p_source)=0
 and p_source!~*'/([.]|%2e){1,2}(/|$)'
 and ((p_licence='CC0 1.0'and p_url='https://creativecommons.org/publicdomain/zero/1.0/')
 or(p_licence='CC BY 4.0'and p_url='https://creativecommons.org/licenses/by/4.0/')
 or(p_licence='CC BY-SA 4.0'and p_url='https://creativecommons.org/licenses/by-sa/4.0/')
 or(p_licence='CC BY 2.0'and p_url='https://creativecommons.org/licenses/by/2.0/')),false)
$$;
revoke all on function public.official_example_credit_valid(text,text,text,text)from public,anon,authenticated;
grant execute on function public.official_example_credit_valid(text,text,text,text)to service_role;
create table public.official_example_accounts(
 user_id uuid primary key references auth.users(id)on delete cascade,
 enabled boolean not null default false
);
create table public.official_example_meals(
 post_id uuid primary key references public.posts(id)on delete cascade,
 user_id uuid not null references public.official_example_accounts(user_id)on delete cascade
);
create table public.official_example_photo_credits(
 media_id uuid primary key references public.post_media(id)on delete cascade,
 author text not null,
 source_url text not null,
 licence text not null,
 licence_url text not null,
 constraint official_example_photo_credit_valid check(public.official_example_credit_valid(author,source_url,licence,licence_url))
);
alter table public.official_example_accounts enable row level security;
alter table public.official_example_meals enable row level security;
alter table public.official_example_photo_credits enable row level security;
revoke all on public.official_example_accounts,public.official_example_meals,public.official_example_photo_credits from public,anon,authenticated;
grant select,insert,update,delete on public.official_example_accounts,public.official_example_meals,public.official_example_photo_credits to service_role;
create function public.official_example_ready(p_post uuid)returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.official_example_meals e
 join public.official_example_accounts a on a.user_id=e.user_id and a.enabled
 join public.posts p on p.id=e.post_id and p.user_id=e.user_id
 join public.profiles profile on profile.id=e.user_id
 where e.post_id=p_post and p.visibility='everyone'and p.status='ready'and p.deleted_at is null
 and profile.handle is not null and not public.is_anonymous_user(e.user_id)
 and exists(select 1 from public.post_media m where m.post_id=e.post_id and m.kind='photo')
 and not exists(select 1 from public.post_media m where m.post_id=e.post_id and m.kind='photo'
 and not exists(select 1 from public.official_example_photo_credits c where c.media_id=m.id
 and public.official_example_credit_valid(c.author,c.source_url,c.licence,c.licence_url))))
$$;
revoke all on function public.official_example_ready(uuid)from public,anon,authenticated;
-- Owner/security-definer projections below call this predicate; clients cannot probe it.
grant execute on function public.official_example_ready(uuid)to service_role;

create or replace function public.read_public_meals(p_ids uuid[]) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if p_ids is null or cardinality(p_ids)>20 or array_position(p_ids,null) is not null then
    raise exception 'Invalid public meal page' using errcode='22023';
  end if;
  if exists(select 1 from public.posts p join public.post_media m on m.post_id=p.id
    where p.id=any(p_ids) and p.visibility='everyone' and p.status='ready'
      and p.deleted_at is null and m.kind='photo'
      and (m.photo_secret is null or m.photo_secret!~'^[a-f0-9]{32}$')) then
    raise exception 'Public photo address unavailable' using errcode='22023';
  end if;
  return query select jsonb_build_object(
    'id',meal.id,'share_code',meal.share_code,'handle',author.handle,
    'example',exists(select 1 from public.official_example_meals e where e.post_id=meal.id),
    'avatar_url',case when author.avatar_media_id is null then null
      else '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
    'eaten_at',meal.eaten_at,'caption',meal.caption,'visibility',meal.visibility,
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'url','/p/'||m.id::text||'_'||m.photo_secret||'_v2_1080.webp',
      'width',m.width,'height',m.height,'not_eaten',m.not_eaten,
      'credit',case when exists(select 1 from public.official_example_meals e where e.post_id=meal.id)then
       (select jsonb_build_object('author',c.author,'source_url',c.source_url,'licence',c.licence,'licence_url',c.licence_url)from public.official_example_photo_credits c where c.media_id=m.id)else null end
    )order by m.position,m.id)from public.post_media m
      where m.post_id=meal.id and m.kind='photo'),'[]'::jsonb),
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
    where meal.id=any(p_ids) and meal.visibility='everyone' and meal.status='ready' and meal.deleted_at is null
    and((not exists(select 1 from public.official_example_meals e where e.post_id=meal.id)and not exists(select 1 from public.official_example_accounts a where a.user_id=meal.user_id))or public.official_example_ready(meal.id))order by meal.eaten_at desc,meal.id desc;
end $$;

-- Existing bounded first-page slots, real meals first (two-per-person fairness).
-- Examples only fill remaining initial slots. Further pages contain real meals.
create or replace function public.public_meal_ids(p_before_eaten timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_excluded_ids uuid[] default null)
returns table(id uuid,eaten_at timestamptz,has_more boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if p_limit is null or p_limit<1 or p_limit>12 or(p_before_eaten is null)<>(p_before_id is null)
 or cardinality(p_excluded_ids)>12 or array_position(p_excluded_ids,null)is not null
 or(p_excluded_ids is null and p_before_eaten is not null)then raise exception 'Invalid public meal page'using errcode='22023';end if;
 return query with eligible as materialized(
  select p.id,p.user_id,p.eaten_at,exists(select 1 from public.official_example_meals e where e.post_id=p.id)as example,
   row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc)as person_position
  from public.posts p where p.visibility='everyone'and p.status='ready'and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
   and((not exists(select 1 from public.official_example_meals e where e.post_id=p.id)and not exists(select 1 from public.official_example_accounts a where a.user_id=p.user_id))or public.official_example_ready(p.id))
 ),real_page as(
  select e.id,e.eaten_at,false as example from eligible e where not e.example
   and(p_excluded_ids is not null or e.person_position<=2)
   and(p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and(p_before_eaten is null or(e.eaten_at,e.id)<(p_before_eaten,p_before_id))
  order by e.eaten_at desc,e.id desc limit p_limit
 ),example_page as(
  select e.id,e.eaten_at,true as example from eligible e where e.example and p_excluded_ids is null
  order by e.eaten_at desc,e.id desc limit greatest(p_limit-(select count(*)::integer from real_page),0)
 ),selected as(select * from real_page union all select * from example_page),more as(
  select exists(select 1 from eligible e where not e.example and not exists(select 1 from selected s where s.id=e.id)
   and(p_excluded_ids is null or not(e.id=any(p_excluded_ids)))
   and(p_before_eaten is null or(e.eaten_at,e.id)<(p_before_eaten,p_before_id)))as present
 )select s.id,s.eaten_at,m.present from selected s cross join more m order by s.example,s.eaten_at desc,s.id desc;
end $$;

-- Fetch at most6 so the server can remove a duplicate sharer and retain5
-- recent other people. The only browser composition is sharer plus those5.
create or replace function public.public_follow_suggestions(p_share_code text default null) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare viewer uuid:=public.joined_uid(); sharer uuid; selected_ids uuid[];
begin
 if viewer is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if p_share_code is not null and p_share_code ~ '^[2-9A-HJ-NP-Za-km-z]{8}$' then
  select p.user_id into sharer from public.posts p where p.id=public.resolve_public_meal_share(p_share_code);
 end if;
 with candidates as (
  select p.id,p.user_id,p.eaten_at,row_number()over(partition by p.user_id order by p.eaten_at desc,p.id desc) as person_position
  from public.posts p where p.visibility='everyone' and p.status='ready' and p.deleted_at is null
   and p.eaten_at<=now()+interval '5 minutes'
   and p.eaten_at>=now()-interval '14 days' and p.user_id<>viewer
   and not exists(select 1 from public.official_example_accounts a where a.user_id=p.user_id)
   and exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo')
   and not exists(select 1 from public.follows f where f.follower_id=viewer and f.followee_id=p.user_id)
 ), selected as (
  select c.id,c.eaten_at,c.user_id from candidates c where c.person_position=1
  order by (c.user_id=sharer) desc nulls last,c.eaten_at desc,c.id desc limit 6
 ) select coalesce(array_agg(s.id order by (s.user_id=sharer) desc nulls last,s.eaten_at desc,s.id desc),array[]::uuid[]) into selected_ids from selected s;
 return query select jsonb_build_object('handle',card->>'handle','avatar_url',card->'avatar_url','photo',card->'photos'->0,'last_eaten_at',card->>'eaten_at')
  from unnest(selected_ids)with ordinality selected(id,position)
  join public.read_public_meals(selected_ids)card on card->>'id'=selected.id::text
  where jsonb_array_length(card->'photos')>0 order by selected.position;
end $$;
notify pgrst,'reload schema';
commit;
