-- #1557/#1558: bounded public projection. Base tables and owner RLS stay private.
-- Front-page requests reuse this projection for their selected IDs. No content cache.
begin;
-- A fresh random code, unrelated to account/post IDs. Rejection sampling is
-- uniform over the readable 57-character alphabet (no 0/O/1/l/I).
create function public.new_meal_share_code() returns text
language plpgsql volatile set search_path=public,extensions,pg_temp as $$
declare alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'; value text := ''; byte integer;
begin
  while length(value)<8 loop
    byte:=get_byte(gen_random_bytes(1),0);
    if byte<228 then value:=value||substr(alphabet,1+(byte%57),1);end if;
  end loop;
  return value;
end $$;
revoke all on function public.new_meal_share_code() from public,anon,authenticated,service_role;
-- Volatile default rewrites existing rows without firing their UPDATE triggers.
alter table public.posts add column share_code text not null default public.new_meal_share_code();
alter table public.posts alter column share_code drop default;
alter table public.posts add constraint posts_share_code_format check(share_code ~ '^[2-9A-HJ-NP-Za-km-z]{8}$');
alter table public.posts add constraint posts_share_code_unique unique(share_code);
create function public.guard_meal_share_code() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare attempt integer;
begin
  if TG_OP='INSERT' then
    -- Retry one collision; lock the candidate until its unique insert commits.
    for attempt in 1..2 loop
      new.share_code:=public.new_meal_share_code();
      perform pg_advisory_xact_lock(hashtextextended('meal-share-code:'||new.share_code,0));
      if not exists(select 1 from public.posts where share_code=new.share_code) then return new;end if;
    end loop;
    raise exception 'A unique meal address could not be created' using errcode='23505';
  elsif new.share_code is distinct from old.share_code then
    raise exception 'Meal share code is immutable' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_meal_share_code() from public,anon,authenticated,service_role;
create trigger guard_meal_share_code before insert or update of share_code on public.posts
  for each row execute function public.guard_meal_share_code();

create function public.read_public_meals(p_ids uuid[]) returns setof jsonb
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
    'avatar_url',case when author.avatar_media_id is null then null
      else '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' end,
    'eaten_at',meal.eaten_at,'caption',meal.caption,'visibility',meal.visibility,
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'url','/p/'||m.id::text||'_'||m.photo_secret||'_1080.webp',
      'width',m.width,'height',m.height,'not_eaten',m.not_eaten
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
    where meal.id=any(p_ids) and meal.visibility='everyone' and meal.status='ready' and meal.deleted_at is null order by meal.eaten_at desc,meal.id desc;
end $$;
revoke all on function public.read_public_meals(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.read_public_meals(uuid[]) to anon,authenticated,service_role;
-- Resolve permission before redirecting, so a private/unknown code has the
-- same response. The code is an address, never an authorization capability.
create function public.resolve_meal_share(p_code text) returns uuid
language sql stable security definer set search_path=public,pg_temp as $$
  select p.id from public.posts p where p.share_code=p_code
    and p.status='ready' and p.deleted_at is null
    and (p.visibility='everyone' or public.can_view_post(p.id))
$$;
revoke all on function public.resolve_meal_share(text) from public,anon,authenticated,service_role;
grant execute on function public.resolve_meal_share(text) to anon,authenticated,service_role;

-- Strip whole handle tokens only, not the same letters inside food names.
-- Latin word boundaries are explicit, independent of the database locale.
-- Japanese/non-Latin handles are removed wherever they occur: Japanese text
-- has no reliable spaces, so privacy takes priority over preserving that token.
create function public.hide_shared_handle(p_text text,p_handle text) returns text
language plpgsql immutable strict set search_path=public,pg_temp as $$
declare rest text:=p_text; result text:=''; before_text text; offset_n integer; after_n integer; left_ch text; right_ch text;
begin
 if length(p_handle)=0 then return p_text;end if;
 -- Offset-based matching cannot safely use a length-changing case fold.
 -- Hide the whole field in that rare locale case rather than expose a name.
 if length(lower(p_text))<>length(p_text) or length(lower(p_handle))<>length(p_handle) then return '';end if;
 while length(rest)>0 loop
  offset_n:=strpos(lower(rest),lower(p_handle));
  if offset_n=0 then result:=result||rest;exit;end if;
  after_n:=offset_n+length(p_handle);before_text:=substr(rest,1,offset_n-1);
  left_ch:=right(case when before_text='' then result else before_text end,1);right_ch:=substr(rest,after_n,1);
  if p_handle ~ '[^A-Za-z0-9_À-ɏ]' or ((left_ch='' or left_ch !~ '[A-Za-z0-9_À-ɏ]') and (right_ch='' or right_ch !~ '[A-Za-z0-9_À-ɏ]')) then
    if left_ch='@' and (length(before_text)=1 or substr(before_text,length(before_text)-1,1) !~ '[A-Za-z0-9_À-ɏ]') then before_text:=left(before_text,length(before_text)-1);end if;
    result:=result||before_text;
  else result:=result||substr(rest,1,after_n-1);
  end if;
  rest:=substr(rest,after_n);
 end loop;
 return btrim(result);
end $$;
revoke all on function public.hide_shared_handle(text,text) from public,anon,authenticated,service_role;

create function public.meal_share_details(p_id uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('code',p.share_code,'visibility',p.visibility,'owner',p.user_id=auth.uid(),'caption',p.caption,
    'caption_no_name',public.hide_shared_handle(p.caption,coalesce(pr.handle,'')),
    'food_names',coalesce((select jsonb_agg(x.name)from(select i.name from public.current_post_items i where i.post_id=p.id order by i.created_at,i.id limit 200)x),'[]'::jsonb),
    'food_names_no_name',coalesce((select jsonb_agg(public.hide_shared_handle(x.name,coalesce(pr.handle,'')))from(select i.name from public.current_post_items i where i.post_id=p.id order by i.created_at,i.id limit 200)x),'[]'::jsonb),
    'has_photo',exists(select 1 from public.post_media m where m.post_id=p.id and m.kind='photo'))
  from public.posts p left join public.profiles pr on pr.id=p.user_id where p.id=p_id and p.status='ready'
    and p.deleted_at is null and public.can_view_post(p.id)
$$;
revoke all on function public.meal_share_details(uuid) from public,anon,authenticated,service_role;
grant execute on function public.meal_share_details(uuid) to authenticated;
-- Private link capabilities are separate from public short addresses.
create table public.meal_share_links(
  post_id uuid primary key references public.posts(id) on delete cascade,
  secret_sha256 text not null unique check(secret_sha256 ~ '^[a-f0-9]{64}$'),
  enabled boolean not null default true,
  encrypted_secret text check(encrypted_secret is null or encrypted_secret ~ '^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$'),
  cipher_key_version text check(cipher_key_version is null or cipher_key_version ~ '^v[1-9][0-9]{0,3}$'),
  show_name boolean not null default true,
  created_at timestamptz not null default now(),
  replaced_at timestamptz not null default now(),
  check(not enabled or (encrypted_secret is not null and cipher_key_version is not null))
);
alter table public.meal_share_links enable row level security;
revoke all on public.meal_share_links from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.meal_share_links to service_role;

create function public.replace_meal_share_link(p_post_id uuid,p_user_id uuid,p_sha256 text,p_ciphertext text,p_key_version text,p_show_name boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_user_id is null or p_show_name is null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
    or p_ciphertext is null or p_ciphertext !~ '^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$'
    or p_key_version is null or p_key_version !~ '^v[1-9][0-9]{0,3}$' then
    raise exception 'Invalid share link' using errcode='22023';
  end if;
  perform 1 from public.posts where id=p_post_id and user_id=p_user_id
    and deleted_at is null and status='ready' for update;
  if not found then return false;end if;
  insert into public.meal_share_links(post_id,secret_sha256,encrypted_secret,cipher_key_version,show_name)
    values(p_post_id,p_sha256,p_ciphertext,p_key_version,p_show_name)
    on conflict(post_id)do update set secret_sha256=excluded.secret_sha256,
      encrypted_secret=excluded.encrypted_secret,cipher_key_version=excluded.cipher_key_version,
      show_name=excluded.show_name,enabled=true,replaced_at=now();
  return true;
end $$;
create function public.configure_meal_share_link(p_post_id uuid,p_user_id uuid,p_enabled boolean,p_show_name boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_user_id is null or p_enabled is null or p_show_name is null then
    raise exception 'Invalid share link' using errcode='22023';
  end if;
  perform 1 from public.posts where id=p_post_id and user_id=p_user_id
    and deleted_at is null for update;
  if not found then return false;end if;
  -- An ended link cannot be revived; creating a new one is explicit replace.
  update public.meal_share_links set enabled=p_enabled,show_name=p_show_name,
    encrypted_secret=case when p_enabled then encrypted_secret else null end,
    cipher_key_version=case when p_enabled then cipher_key_version else null end
    where post_id=p_post_id and (not p_enabled or enabled);
  return found;
end $$;
create function public.owner_meal_link_cipher(p_post_id uuid,p_user_id uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('enabled',l.enabled,'show_name',l.show_name,
   'ciphertext',l.encrypted_secret,'key_version',l.cipher_key_version,'sha256',l.secret_sha256)
 from public.meal_share_links l join public.posts p on p.id=l.post_id
 where p.id=p_post_id and p.user_id=p_user_id and p.deleted_at is null
$$;
revoke all on function public.replace_meal_share_link(uuid,uuid,text,text,text,boolean),public.configure_meal_share_link(uuid,uuid,boolean,boolean),public.owner_meal_link_cipher(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.replace_meal_share_link(uuid,uuid,text,text,text,boolean),public.configure_meal_share_link(uuid,uuid,boolean,boolean),public.owner_meal_link_cipher(uuid,uuid) to service_role;
create function public.owner_meal_link_status(p_ids uuid[]) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if p_ids is null or cardinality(p_ids)>50 then raise exception 'Invalid meal page' using errcode='22023';end if;
  return query select jsonb_build_object('post_id',p.id,'shared_by_link',coalesce(l.enabled,false),'show_name',coalesce(l.show_name,true))
    from public.posts p left join public.meal_share_links l on l.post_id=p.id
    where p.id=any(p_ids) and p.user_id=auth.uid() and p.deleted_at is null;
end $$;
revoke all on function public.owner_meal_link_status(uuid[]) from public,anon,authenticated,service_role;
grant execute on function public.owner_meal_link_status(uuid[]) to authenticated;

-- Only the server may resolve a hash. Never expose this private descriptor RPC
-- to anon/authenticated or reuse the Everyone projection for capability access.
create function public.read_meal_share_link(p_sha256 text) returns jsonb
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
    where l.secret_sha256=p_sha256 and l.enabled and p.deleted_at is null and p.status='ready'
$$;
revoke all on function public.read_meal_share_link(text) from public,anon,authenticated,service_role;
grant execute on function public.read_meal_share_link(text) to service_role;

-- Only failed lookups consume the limiter. Valid opens ignore it entirely.
create table public.meal_link_failures(
  address_sha256 text not null check(address_sha256 ~ '^[a-f0-9]{64}$'),
  minute timestamptz not null,
  failures integer not null check(failures between 1 and 31),
  primary key(address_sha256,minute)
);
create index meal_link_failures_minute on public.meal_link_failures(minute);
alter table public.meal_link_failures enable row level security;
revoke all on public.meal_link_failures from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.meal_link_failures to service_role;
create function public.read_limited_meal_share(p_sha256 text,p_address_sha256 text) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare meal jsonb; tick timestamptz:=date_trunc('minute',statement_timestamp()); failed_n integer;
begin
 if p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$' or p_address_sha256 is null or p_address_sha256 !~ '^[a-f0-9]{64}$' then
  raise exception 'Invalid lookup' using errcode='22023';
 end if;
 meal:=public.read_meal_share_link(p_sha256);
 if meal is not null then return jsonb_build_object('status',200,'meal',meal);end if;
 delete from public.meal_link_failures where minute<tick-interval '2 minutes';
 insert into public.meal_link_failures values(p_address_sha256,tick,1)
  on conflict(address_sha256,minute)do update set failures=public.meal_link_failures.failures+1
  where public.meal_link_failures.failures<31 returning failures into failed_n;
 return jsonb_build_object('status',case when coalesce(failed_n,31)>30 then 429 else 404 end);
end $$;
revoke all on function public.read_limited_meal_share(text,text) from public,anon,authenticated,service_role;
grant execute on function public.read_limited_meal_share(text,text) to service_role;

-- Narrowing rotates photo capabilities but intentionally keeps the explicit
-- link alive. Deletion ends the link permanently, including after a restore.
create function public.rotate_narrowed_meal_photos() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if (old.deleted_at is null and new.deleted_at is not null)
    or (case new.visibility when 'everyone' then 3 when 'followers' then 2 else 1 end
        < case old.visibility when 'everyone' then 3 when 'followers' then 2 else 1 end) then
    update public.post_media set photo_secret=replace(gen_random_uuid()::text,'-','')
      where post_id=new.id and kind='photo';
  end if;
  if old.deleted_at is null and new.deleted_at is not null then
    update public.meal_share_links set enabled=false,encrypted_secret=null,cipher_key_version=null where post_id=new.id;
  end if;
  return new;
end $$;
revoke all on function public.rotate_narrowed_meal_photos() from public,anon,authenticated,service_role;
create trigger rotate_narrowed_meal_photos before update of visibility,deleted_at on public.posts
  for each row execute function public.rotate_narrowed_meal_photos();
notify pgrst,'reload schema';
commit;
