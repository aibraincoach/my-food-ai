-- #1689 local candidate: admission/decision foundation. Do not ship before
-- read gates, worker consumers and owner routes are integrated and verified.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

-- No backfill: historical photos retain their existing access contract.
-- Rows are created in the transaction that makes a new photo current.
create table public.post_photo_screens (
 media_id uuid primary key references public.post_media(id) on delete cascade,
 post_id uuid not null references public.posts(id) on delete cascade,
 generation uuid not null default gen_random_uuid(),
 verdict text not null default 'pending' check(verdict in
  ('pending','none','sexual','nudity','minor_sexual_or_abusive','violence','unknown')),
 released boolean not null default false,
 decided_at timestamptz,
 source_sha256 text check(source_sha256 is null or source_sha256 ~ '^[a-f0-9]{64}$')
);
create index post_photo_screens_post on public.post_photo_screens(post_id);
create index post_media_photo_source_path on public.post_media(storage_path) where kind='photo';
create index post_media_photo_feed_path on public.post_media((regexp_replace(storage_path,'[.]jpg$','.feed.jpg'))) where kind='photo';
alter table public.post_photo_screens enable row level security;
revoke all on public.post_photo_screens from public,anon,authenticated,service_role;
grant select on public.post_photo_screens to service_role;

create function public.admit_photo_screen() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op='UPDATE' and (new.post_id,new.storage_path,new.kind)
  is not distinct from (old.post_id,old.storage_path,old.kind) then return new;end if;
 -- Match publication/worker lock order. Deletion removes the screen by FK.
 perform 1 from public.posts where id=new.post_id for update;
 if new.kind='photo' then
  insert into public.post_photo_screens(media_id,post_id) values(new.id,new.post_id)
  on conflict(media_id) do update set post_id=excluded.post_id,
   generation=gen_random_uuid(),verdict='pending',released=false,decided_at=null,source_sha256=null;
 else
  delete from public.post_photo_screens where media_id=new.id;
 end if;
 return new;
end $$;
revoke all on function public.admit_photo_screen() from public,anon,authenticated,service_role;
create trigger post_media_photo_screen after insert or update of post_id,storage_path,kind
 on public.post_media for each row execute function public.admit_photo_screen();

-- Storage paths are mutable under the existing owner policies. Invalidate
-- both the original and its feed rendition on content writes, including a
-- delete/reinsert at the same path and replacement of a historical photo.
-- This adds no historical scan; only the affected current media are touched.
create function public.invalidate_photo_screen_object() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare paths text[]:='{}'; target uuid;
begin
 if tg_op<>'INSERT' and old.bucket_id='media' then paths:=array_append(paths,old.name);end if;
 if tg_op<>'DELETE' and new.bucket_id='media' then paths:=array_append(paths,new.name);end if;
 if cardinality(paths)>0 then
  -- Parent locks serialize the generation reset with a worker/owner decision.
  for target in select distinct m.post_id from public.post_media m
   where m.kind='photo' and (m.storage_path=any(paths)
    or regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg')=any(paths))
   order by m.post_id loop
   perform 1 from public.posts where id=target for update;
   insert into public.post_photo_screens(media_id,post_id)
    select m.id,m.post_id from public.post_media m where m.post_id=target
     and m.kind='photo' and (m.storage_path=any(paths)
      or regexp_replace(m.storage_path,'[.]jpg$','.feed.jpg')=any(paths))
   on conflict(media_id) do update set generation=gen_random_uuid(),
    verdict='pending',released=false,decided_at=null,source_sha256=null;
  end loop;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke all on function public.invalidate_photo_screen_object() from public,anon,authenticated,service_role;
create trigger storage_photo_screen_create_delete after insert or delete on storage.objects
 for each row execute function public.invalidate_photo_screen_object();
-- Watch an object version column when the target catalog provides it. The
-- disposable fixture exercises metadata and version. Listen to assignment, even if a same-sized replacement
-- has identical metadata; access timestamps alone do not reset a decision.
do $$declare columns text:='bucket_id,name,metadata';begin
 if exists(select 1 from pg_attribute where attrelid='storage.objects'::regclass
  and attname='version' and not attisdropped) then columns:=columns||',version';end if;
 execute 'create trigger storage_photo_screen_content_update after update of '
  ||columns||' on storage.objects for each row execute function public.invalidate_photo_screen_object()';
end $$;

-- Receipts bind an owner response's actual original bytes to its generation.
create table public.photo_screen_inspections (
 id uuid primary key default gen_random_uuid(), actor_id uuid not null,
 post_id uuid not null,media_id uuid not null,generation uuid not null,
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default(clock_timestamp()+interval '15 minutes'),
 used_action text check(used_action in('release','remove')),
 used_at timestamptz
);
create index photo_screen_inspections_expiry on public.photo_screen_inspections(expires_at);
create table public.photo_screen_decisions (
 id bigint generated always as identity primary key,actor_id uuid not null,
 post_id uuid not null,media_id uuid not null,generation uuid not null,
 source_sha256 text not null check(source_sha256 ~ '^[a-f0-9]{64}$'),
 action text not null check(action in('release','remove')),verdict text not null,
 inspection_id uuid not null unique,created_at timestamptz not null default clock_timestamp()
);
-- No cascading account/post keys: deletion must not erase the decision audit.
create index photo_screen_decisions_post_action on public.photo_screen_decisions(post_id,action);
alter table public.photo_screen_inspections enable row level security;
alter table public.photo_screen_decisions enable row level security;
revoke all on public.photo_screen_inspections,public.photo_screen_decisions from public,anon,authenticated,service_role;
revoke all on sequence public.photo_screen_decisions_id_seq from public,anon,authenticated,service_role;
grant select on public.photo_screen_inspections,public.photo_screen_decisions to service_role;

-- An internal predicate: supplied actors are accepted only inside trusted
-- audited read functions. It is not a client-callable supplied-identity RPC.
create function public.photo_screen_allows(p_post uuid,p_actor uuid default null)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.posts p where p.id=p_post and p.deleted_at is null
  and (p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')
   or (not exists(select 1 from public.photo_screen_decisions d where d.post_id=p.id and d.action='remove')
    and not exists(select 1 from public.post_photo_screens s where s.post_id=p.id
    and (s.source_sha256 is null or (s.verdict<>'none' and not s.released))))))
$$;
revoke all on function public.photo_screen_allows(uuid,uuid) from public,anon,authenticated,service_role;

-- A model decision refers only to the exact media generations it saw. A
-- replacement creates a new generation; an unrelated new photo keeps its own
-- pending hold even if an earlier job finishes. No decision modifies nutrition.
create function public.record_photo_screen(p_post uuid,p_job uuid,p_expected jsonb,p_verdict text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare proposed integer;matched integer;
begin
 perform 1 from public.posts where id=p_post and deleted_at is null for update;
 if not found then return false;end if;
 perform 1 from public.jobs where id=p_job and post_id=p_post and status='running' for update;
 if not found or not public.post_work_matches(p_post,p_job) then
  raise exception 'Screening job no longer owns meal' using errcode='PT409';end if;
 if jsonb_typeof(p_expected) is distinct from 'array' or jsonb_array_length(p_expected)>8 then
  raise exception 'Invalid screening snapshot' using errcode='22023';end if;
 select count(*),count(distinct e->>'media_id') into proposed,matched from jsonb_array_elements(p_expected)e;
 if proposed<>matched or exists(select 1 from jsonb_array_elements(p_expected)e
  where jsonb_typeof(e) is distinct from 'object' or not(e ?& array['media_id','generation']))then
  raise exception 'Invalid screening snapshot' using errcode='22023';end if;
 select count(*) into matched from public.post_photo_screens s
 join public.post_media m on m.id=s.media_id and m.post_id=s.post_id and m.kind='photo'
 join jsonb_array_elements(p_expected)e on s.media_id=(e->>'media_id')::uuid
  and s.generation=(e->>'generation')::uuid where s.post_id=p_post;
 if matched<>proposed then return false;end if;
 update public.post_photo_screens s set verdict=case when p_verdict in
  ('none','sexual','nudity','minor_sexual_or_abusive','violence','unknown') then p_verdict else 'unknown' end,
  source_sha256=case when e->>'sha256' ~ '^[a-f0-9]{64}$' then e->>'sha256' else null end,
  decided_at=clock_timestamp()
 from jsonb_array_elements(p_expected)e where s.post_id=p_post
  and s.media_id=(e->>'media_id')::uuid and s.generation=(e->>'generation')::uuid
  -- Owner release has precedence for this exact generation. Media replacement
  -- resets it through admission; a worker never clears an owner's decision.
  and not s.released
  -- A later model answer cannot release a confirmed flag, even when the
  -- generation and input digest are identical. Only the audited owner path
  -- may release it; admission/content invalidation creates a new generation.
  and s.verdict not in ('sexual','nudity','minor_sexual_or_abusive','violence');
 return true;
end $$;
revoke all on function public.record_photo_screen(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.record_photo_screen(uuid,uuid,jsonb,text) to service_role;
-- Current shared/public/admin projections retain their signatures and ACLs.
-- Replacing bodies preserves OIDs used by existing callers and policies.

create or replace function public.can_view_post(p_post_id uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select auth.uid() is not null and exists(
    select 1 from public.posts p where p.id=p_post_id and p.deleted_at is null and public.photo_screen_allows(p.id,auth.uid())
      and (p.user_id=auth.uid() or p.visibility='everyone'
        or (p.visibility='followers' and exists(
          select 1 from public.follows f where f.follower_id=auth.uid()
            and f.followee_id=p.user_id and f.status='accepted')))
  )
$$;

create or replace function public.read_public_meals(p_ids uuid[]) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if p_ids is null or cardinality(p_ids)>20 or array_position(p_ids,null) is not null then
    raise exception 'Invalid public meal page' using errcode='22023';
  end if;
  if exists(select 1 from public.posts p join public.post_media m on m.post_id=p.id
    where p.id=any(p_ids) and p.visibility='everyone' and p.status='ready'
      and p.deleted_at is null and public.photo_screen_allows(p.id,null) and m.kind='photo'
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
    where meal.id=any(p_ids) and public.photo_screen_allows(meal.id,null) and meal.visibility='everyone' and meal.status='ready' and meal.deleted_at is null
    and((not exists(select 1 from public.official_example_meals e where e.post_id=meal.id)and not exists(select 1 from public.official_example_accounts a where a.user_id=meal.user_id))or public.official_example_ready(meal.id))order by meal.eaten_at desc,meal.id desc;
end $$;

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
  from public.posts p where public.photo_screen_allows(p.id,null) and p.visibility='everyone'and p.status='ready'and p.deleted_at is null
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
  from public.posts p where public.photo_screen_allows(p.id,null) and p.visibility='everyone' and p.status='ready' and p.deleted_at is null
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

create or replace function public.resolve_meal_share(p_code text) returns uuid
language sql stable security definer set search_path=public,pg_temp as $$
  select p.id from public.posts p where p.share_code=p_code
    and public.photo_screen_allows(p.id,auth.uid()) and p.status='ready' and p.deleted_at is null
    and (p.visibility='everyone' or public.can_view_post(p.id))
$$;

create or replace function public.resolve_public_meal_share(p_code text) returns uuid
language sql stable security definer set search_path=public,pg_temp as $$
 select p.id from public.posts p where p.id=public.resolve_meal_share(p_code)
  and public.photo_screen_allows(p.id,null) and p.visibility='everyone' and p.status='ready' and p.deleted_at is null
$$;

create or replace function public.read_meal_share_link(p_sha256 text) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'id',p.id,'caption',case when l.show_name then p.caption else public.hide_shared_handle(p.caption,author.handle) end,'eaten_at',p.eaten_at,
    'show_name',l.show_name,
    'handle',case when l.show_name then author.handle else null end,
    'avatar_url',case when l.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'width',m.width,'height',m.height)order by m.position,m.id)
      from public.post_media m where m.post_id=p.id and m.kind='photo'),'[]'::jsonb),
    'items',coalesce((select jsonb_agg(jsonb_build_object(
      'id',i.id,'name',case when l.show_name then i.name else public.hide_shared_handle(i.name,author.handle) end,'portion_text',i.portion_text,'portion_grams',i.portion_grams,
      'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,
      'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg,
      'micronutrients','[]'::jsonb,'not_eaten_grams',i.not_eaten_grams,
      'not_eaten_calories',i.not_eaten_calories,'not_eaten_count_text',i.not_eaten_count_text,
      'count_text',i.count_text
    )order by i.created_at,i.id)from public.post_items i left join public.item_nutrition n on n.post_item_id=i.id
      where i.post_id=p.id and i.superseded_at is null),'[]'::jsonb)
  )from public.meal_share_links l join public.posts p on p.id=l.post_id
    join public.profiles author on author.id=p.user_id
    where public.photo_screen_allows(p.id,null) and l.secret_sha256=p_sha256 and l.enabled and p.deleted_at is null and p.status='ready'
$$;

create or replace function public.admin_read_content(p_actor uuid,p_surface text,p_target uuid default null,p_post uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 12,p_request_nonce uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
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
   and((p_surface='person'and p.user_id=p_target)or(p_surface='feed'and p.status='ready'and p.visibility in('everyone','followers')and exists(select 1 from public.follows f where f.follower_id=p_target and f.followee_id=p.user_id and f.status='accepted')))
   and(p_before is null or(p.eaten_at,p.id)<(p_before,p_before_id))order by p.eaten_at desc,p.id desc limit p_limit+1
 )page;
 return jsonb_build_object('person',(select jsonb_build_object('id',id,'handle',handle,'display_name',display_name,'email',case when p_surface='person'then(select email from auth.users where id=p_target)else null end)from public.profiles where id=p_target),'posts',payload,'facts',case when p_surface='person'then public.admin_console_person_facts(p_actor,p_target,array(select (entry->>'id')::uuid from jsonb_array_elements(payload)with ordinality as e(entry,n)where n<=12))else null end);
end$$;

create or replace function public.admin_read_photo(p_actor uuid,p_post uuid,p_media uuid)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare photo jsonb;begin
 perform public.admin_begin_view(p_actor,null,'photo',p_post);
 select jsonb_build_object('storage_path',m.storage_path)into photo from public.post_media m join public.posts p on p.id=m.post_id where p.id=p_post and p.deleted_at is null and public.photo_screen_allows(p.id,p_actor) and m.id=p_media and m.kind='photo';
 if photo is null then raise exception 'Unavailable'using errcode='42501';end if;return photo;
end$$;

-- Current photo authorization and byte identity for trusted server readers.
-- No caller-provided actor is exposed to anon/authenticated RPC clients.
create function public.read_photo_screen(p_post_id uuid,p_media_id uuid,p_actor uuid default null)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select case when s.media_id is null then jsonb_build_object('mode','legacy')
  when p.user_id=p_actor or exists(select 1 from public.profiles a where a.id=p_actor and a.role='owner')
   then jsonb_build_object('mode','inspect','generation',s.generation,'sha256',s.source_sha256)
  else jsonb_build_object('mode','screened','generation',s.generation,'sha256',s.source_sha256)end
 from public.post_media m join public.posts p on p.id=m.post_id
 left join public.post_photo_screens s on s.media_id=m.id
 where p.id=p_post_id and m.id=p_media_id and m.kind='photo' and p.deleted_at is null
 and (s.media_id is null or s.post_id=p.id)
 and public.photo_screen_allows(p.id,p_actor)
$$;
revoke all on function public.read_photo_screen(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.read_photo_screen(uuid,uuid,uuid) to service_role;

create function public.record_photo_inspection(p_actor uuid,p_post uuid,p_media uuid,p_generation uuid,p_sha256 text)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare receipt uuid;
begin
 perform public.require_admin_actor(p_actor,true);
 if p_sha256 is null or p_sha256!~'^[a-f0-9]{64}$'then raise exception 'Invalid inspection'using errcode='22023';end if;
 perform 1 from public.posts where id=p_post and deleted_at is null for update;
 if not found then return null;end if;
 perform 1 from public.post_photo_screens s join public.post_media m on m.id=s.media_id and m.post_id=s.post_id
  where s.post_id=p_post and s.media_id=p_media and s.generation=p_generation and m.kind='photo'for update of s;
 if not found then return null;end if;
 -- Bounded housekeeping; completed decision audit rows are never removed here.
 delete from public.photo_screen_inspections where id in(
  select id from public.photo_screen_inspections where expires_at<clock_timestamp()-interval '1 day'order by expires_at limit 100);
 insert into public.photo_screen_inspections(actor_id,post_id,media_id,generation,source_sha256)
 values(p_actor,p_post,p_media,p_generation,p_sha256)returning id into receipt;
 return receipt;
end $$;
revoke all on function public.record_photo_inspection(uuid,uuid,uuid,uuid,text)from public,anon,authenticated;
grant execute on function public.record_photo_inspection(uuid,uuid,uuid,uuid,text)to service_role;

create function public.decide_photo_screen(p_actor uuid,p_post uuid,p_media uuid,p_inspection uuid,p_action text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare meal public.posts;screen public.post_photo_screens;receipt public.photo_screen_inspections;
begin
 perform public.require_admin_actor(p_actor,true);
 if p_action is null or p_action not in('release','remove')then raise exception 'Invalid decision'using errcode='22023';end if;
 select *into meal from public.posts where id=p_post for update;
 if not found then return false;end if;
 select *into screen from public.post_photo_screens where post_id=p_post and media_id=p_media for update;
 if not found then return false;end if;
 select *into receipt from public.photo_screen_inspections where id=p_inspection and actor_id=p_actor
  and post_id=p_post and media_id=p_media and generation=screen.generation for update;
 if not found then return false;end if;
 if receipt.used_action is not null then return receipt.used_action=p_action;end if;
 if receipt.expires_at<=clock_timestamp() or meal.deleted_at is not null then return false;end if;
 -- A poster restoring their trash cannot reverse an owner's moderation removal.
 if exists(select 1 from public.photo_screen_decisions where post_id=p_post and action='remove')then return false;end if;
 if p_action='release'then
  update public.post_photo_screens set released=true,source_sha256=receipt.source_sha256
   where media_id=p_media and post_id=p_post and generation=receipt.generation;
 else
  -- Same locked soft-delete mutation as owner_remove_post_data's delete branch;
  -- never impersonate the poster or purge storage through this decision path.
  update public.posts set deleted_at=now()where id=p_post;
 end if;
 insert into public.photo_screen_decisions(actor_id,post_id,media_id,generation,source_sha256,action,verdict,inspection_id)
 values(p_actor,p_post,p_media,receipt.generation,receipt.source_sha256,p_action,screen.verdict,receipt.id);
 update public.photo_screen_inspections set used_action=p_action,used_at=clock_timestamp()where id=receipt.id;
 return true;
end $$;
revoke all on function public.decide_photo_screen(uuid,uuid,uuid,uuid,text)from public,anon,authenticated;
grant execute on function public.decide_photo_screen(uuid,uuid,uuid,uuid,text)to service_role;

-- Historical report records retain their existing deleted-meal contract;
-- screening holds still apply, including retained owner-removal decisions.
create function public.photo_screen_report_allows(p_post uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from public.profiles where id=p_actor and role='owner')
 or exists(select 1 from public.posts where id=p_post and user_id=p_actor)
 or(not exists(select 1 from public.photo_screen_decisions where post_id=p_post and action='remove')
  and not exists(select 1 from public.post_photo_screens where post_id=p_post
   and(source_sha256 is null or(verdict<>'none'and not released))))
$$;
revoke all on function public.photo_screen_report_allows(uuid,uuid)from public,anon,authenticated,service_role;

create or replace function public.admin_report_groups(p_actor uuid,p_post_id uuid default null)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
 perform public.admin_begin_view(p_actor,null,'reports',p_post_id);
 with periods(days) as (values(7),(30)), entries as (
 select p.days,r.* from periods p join public.meal_reports r on r.created_at>=now()-make_interval(days=>p.days)
 where (p_post_id is null or r.post_id=p_post_id) and public.photo_screen_report_allows(r.post_id,p_actor)
 ), food_entries as (
 -- A total/down report concerns each recorded food; an item flag concerns only
 -- that selected item. Repeated occurrences of one record count once/report.
 select distinct e.days,e.id,coalesce(item->'food_record',jsonb_build_object('state','unresolved','kind','unrecorded','key',null)) as identity
 from entries e cross join lateral jsonb_array_elements(e.snapshot->'items') item
 where e.target_item_id is null or item->>'id'=e.target_item_id::text
 ), grouped as (
 select days,'reason' as dimension,reason as key,count(*) as count,null::text as source_kind,null::text as identity_state from entries group by days,reason
 union all select days,'food',identity->>'key',count(*),identity->>'kind',identity->>'state' from food_entries group by days,identity->>'key',identity->>'kind',identity->>'state'
 union all select days,'person',user_id::text,count(*),null,null from entries group by days,user_id
 ) select coalesce(jsonb_agg(to_jsonb(grouped) order by days,dimension,count desc,key),'[]'::jsonb) into result from grouped;
 return result;
end $$;
revoke all on function public.admin_report_groups(uuid,uuid)from public,anon,authenticated;
grant execute on function public.admin_report_groups(uuid,uuid)to service_role;
create or replace function public.admin_read_reports(p_actor uuid,p_post_id uuid default null,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 25)returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_limit is null or p_limit<1 or p_limit>50 or((p_before is null)<>(p_before_id is null))then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_begin_view(p_actor,null,'reports',p_post_id);
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'post_id',r.post_id,'user_id',r.user_id,'kind',r.kind,'reason',r.reason,'note',r.note,'target_item_id',r.target_item_id,'created_at',r.created_at,'mail_state',o.state,'mail_attempts',o.attempts,'completed_at',o.completed_at)order by r.created_at desc,r.id desc),'[]')into result from(select *from public.meal_reports where public.photo_screen_report_allows(post_id,p_actor)and(p_post_id is null or post_id=p_post_id)and(p_before is null or(created_at,id)<(p_before,p_before_id))order by created_at desc,id desc limit p_limit+1)r join public.meal_report_outbox o on o.id=r.outbox_id;
 return result;
end$$;
revoke all on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)from public,anon,authenticated;
grant execute on function public.admin_read_reports(uuid,uuid,timestamptz,uuid,integer)to service_role;

create or replace function public.admin_post_content(p_id uuid)returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',p.id,'user_id',p.user_id,'caption',p.caption,'eaten_at',p.eaten_at,'created_at',p.created_at,'status',p.status,'visibility',p.visibility,'servings',p.servings,
 'items',(select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'portion_text',i.portion_text,'portion_grams',i.portion_grams,'calories',n.calories,'protein_g',n.protein_g,'carbs_g',n.carbs_g,'fat_g',n.fat_g,'fibre_g',n.fibre_g,'sugar_g',n.sugar_g,'sodium_mg',n.sodium_mg)order by i.id),'[]')from public.current_post_items i left join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p.id),
 'screening',jsonb_build_object('held',not public.photo_screen_allows(p.id,null),'photos',(select coalesce(jsonb_agg(jsonb_build_object('media_id',s.media_id,'generation',s.generation,'verdict',s.verdict,'released',s.released,'missing_digest',s.source_sha256 is null)order by s.media_id),'[]'::jsonb)from public.post_photo_screens s where s.post_id=p.id)),
 'photos',(select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'position',m.position,'width',m.width,'height',m.height)order by m.position,m.id),'[]')from public.post_media m where m.post_id=p.id and m.kind='photo'))from public.posts p where p.id=p_id and p.deleted_at is null
$$;
revoke all on function public.admin_post_content(uuid)from public,anon,authenticated,service_role;


-- Trace content has the same held-meal boundary as audited meal reads. The
-- nonce shares the existing page-open audit; every page rechecks live access.
create function public.admin_read_screened_trace(p_actor uuid,p_post uuid,p_before timestamptz,p_before_id uuid,p_request_nonce uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;begin
 if p_request_nonce is null or (p_before is null)<>(p_before_id is null)then raise exception 'Unavailable'using errcode='22023';end if;
 perform public.admin_record_open(p_actor,null,'trace',p_post,p_request_nonce);
 if not public.photo_screen_allows(p_post,p_actor)then raise exception 'Unavailable'using errcode='42501';end if;
 select coalesce(jsonb_agg(to_jsonb(page)order by page.started_at,page.id),'[]'::jsonb)into result from(
  select id,kind,started_at,duration_ms,input_tokens,output_tokens,request_text,response_text,fdc_id,reference_ref,error
  from public.model_calls where post_id=p_post and(p_before is null or(started_at,id)>(p_before,p_before_id))
  order by started_at,id limit 100
 )page;
 return result;
end $$;
revoke all on function public.admin_read_screened_trace(uuid,uuid,timestamptz,uuid,uuid)from public,anon,authenticated;
grant execute on function public.admin_read_screened_trace(uuid,uuid,timestamptz,uuid,uuid)to service_role;

notify pgrst,'reload schema';
commit;
