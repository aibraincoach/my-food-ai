-- #1810 Part 2: whole-meal private share links. A group link resolves every
-- photo and food of the group while the group exists; splitting deletes the
-- group and cascades its link, so the whole-meal link ends. Old per-post links
-- stay per-post and still show only their own photo.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';

create table public.meal_group_share_links(
 group_id uuid primary key references public.meal_groups(id) on delete cascade,
 secret_sha256 text not null unique check(secret_sha256 ~ '^[a-f0-9]{64}$'),
 enabled boolean not null default true,
 encrypted_secret text check(encrypted_secret is null or encrypted_secret ~ '^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$'),
 cipher_key_version text check(cipher_key_version is null or cipher_key_version ~ '^v[1-9][0-9]{0,3}$'),
 show_name boolean not null default true,
 created_at timestamptz not null default now(),
 replaced_at timestamptz not null default now(),
 check(not enabled or (encrypted_secret is not null and cipher_key_version is not null))
);
alter table public.meal_group_share_links enable row level security;
revoke all on public.meal_group_share_links from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.meal_group_share_links to service_role;

create function public.replace_meal_group_share_link(p_group_id uuid,p_user_id uuid,p_sha256 text,p_ciphertext text,p_key_version text,p_show_name boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_user_id is null or p_show_name is null or p_sha256 is null or p_sha256 !~ '^[a-f0-9]{64}$'
  or p_ciphertext is null or p_ciphertext !~ '^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{51}$'
  or p_key_version is null or p_key_version !~ '^v[1-9][0-9]{0,3}$' then
  raise exception 'Invalid share link' using errcode='22023';
 end if;
 perform 1 from public.meal_groups where id=p_group_id and user_id=p_user_id for update;
 if not found then return false; end if;
 insert into public.meal_group_share_links(group_id,secret_sha256,encrypted_secret,cipher_key_version,show_name)
  values(p_group_id,p_sha256,p_ciphertext,p_key_version,p_show_name)
  on conflict(group_id) do update set secret_sha256=excluded.secret_sha256,
   encrypted_secret=excluded.encrypted_secret,cipher_key_version=excluded.cipher_key_version,
   show_name=excluded.show_name,enabled=true,replaced_at=now();
 return true;
end $$;

create function public.configure_meal_group_share_link(p_group_id uuid,p_user_id uuid,p_enabled boolean,p_show_name boolean) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_user_id is null or p_enabled is null or p_show_name is null then
  raise exception 'Invalid share link' using errcode='22023';
 end if;
 perform 1 from public.meal_groups where id=p_group_id and user_id=p_user_id for update;
 if not found then return false; end if;
 update public.meal_group_share_links set enabled=p_enabled,show_name=p_show_name,
  encrypted_secret=case when p_enabled then encrypted_secret else null end,
  cipher_key_version=case when p_enabled then cipher_key_version else null end
  where group_id=p_group_id and (not p_enabled or enabled);
 return found;
end $$;

create function public.owner_meal_group_link_cipher(p_group_id uuid,p_user_id uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('enabled',l.enabled,'show_name',l.show_name,
   'ciphertext',l.encrypted_secret,'key_version',l.cipher_key_version,'sha256',l.secret_sha256)
 from public.meal_group_share_links l join public.meal_groups g on g.id=l.group_id
 where g.id=p_group_id and g.user_id=p_user_id
$$;

revoke all on function public.replace_meal_group_share_link(uuid,uuid,text,text,text,boolean),
 public.configure_meal_group_share_link(uuid,uuid,boolean,boolean),
 public.owner_meal_group_link_cipher(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.replace_meal_group_share_link(uuid,uuid,text,text,text,boolean),
 public.configure_meal_group_share_link(uuid,uuid,boolean,boolean),
 public.owner_meal_group_link_cipher(uuid,uuid) to service_role;

-- Owner-only preview for the group link panel (same shape as meal_share_details).
create function public.meal_group_share_details(p_group_id uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('code',first_post.share_code,'visibility',first_post.visibility,'owner',true,
    'caption',coalesce(g.caption_override,first_caption.caption,first_post.caption),
    'caption_no_name',public.hide_shared_handle(coalesce(g.caption_override,first_caption.caption,first_post.caption),coalesce(pr.handle,'')),
    'food_names',coalesce((select jsonb_agg(x.name)from(select i.name from public.current_post_items i
      join public.meal_group_posts gp on gp.post_id=i.post_id where gp.group_id=g.id order by gp.position,i.created_at,i.id limit 200)x),'[]'::jsonb),
    'food_names_no_name',coalesce((select jsonb_agg(public.hide_shared_handle(x.name,coalesce(pr.handle,'')))from(select i.name from public.current_post_items i
      join public.meal_group_posts gp on gp.post_id=i.post_id where gp.group_id=g.id order by gp.position,i.created_at,i.id limit 200)x),'[]'::jsonb),
    'has_photo',first_photo.id is not null,
    'photo_url',case when first_photo.id is not null then '/api/social/photo/'||first_photo.id::text||'_v2_1080.webp' end)
  from public.meal_groups g join public.profiles pr on pr.id=g.user_id
  join lateral (select p.* from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
    where gp.group_id=g.id order by gp.position,gp.post_id limit 1) first_post on true
  left join lateral (select p.caption from public.meal_group_posts gp join public.posts p on p.id=gp.post_id
    where gp.group_id=g.id and btrim(coalesce(p.caption,''))<>'' order by gp.position,gp.post_id limit 1) first_caption on true
  left join lateral (select m.id from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo'
    where gp.group_id=g.id order by gp.position,m.position,m.id limit 1) first_photo on true
  where g.id=p_group_id and g.user_id=auth.uid()
    and (select count(*) from public.meal_group_posts m where m.group_id=g.id)>=2
$$;
revoke all on function public.meal_group_share_details(uuid) from public,anon,authenticated,service_role;
grant execute on function public.meal_group_share_details(uuid) to authenticated;

-- Per-post links keep their own photo; a group link resolves the whole group
-- only while the group exists and every member is ready and undeleted.
create or replace function public.read_meal_share_link(p_sha256 text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  select jsonb_build_object(
    'id',p.id,'caption',case when l.show_name then p.caption else public.hide_shared_handle(p.caption,author.handle) end,'eaten_at',p.eaten_at,
    'show_name',l.show_name,
    'handle',case when l.show_name then author.handle else null end,
    'avatar_url',case when l.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'post_id',m.post_id,'width',m.width,'height',m.height)order by m.position,m.id)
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
  ) into result
  from public.meal_share_links l join public.posts p on p.id=l.post_id
    join public.profiles author on author.id=p.user_id
    where public.photo_screen_allows(p.id,null) and l.secret_sha256=p_sha256 and l.enabled and p.deleted_at is null and p.status='ready';
  if result is not null then return result; end if;

  select jsonb_build_object(
    'id',first_post.id,
    'caption',case when gl.show_name then coalesce(g.caption_override,first_caption.caption,first_post.caption)
      else public.hide_shared_handle(coalesce(g.caption_override,first_caption.caption,first_post.caption),author.handle) end,
    'eaten_at',first_post.eaten_at,
    'show_name',gl.show_name,
    'handle',case when gl.show_name then author.handle else null end,
    'avatar_url',case when gl.show_name and author.avatar_media_id is not null
      then '/a/'||author.avatar_media_id::text||'_'||author.avatar_secret||'.webp' else null end,
    'photos',coalesce((select jsonb_agg(jsonb_build_object('media_id',m.id,'post_id',m.post_id,'width',m.width,'height',m.height)order by gp.position,m.position,m.id)
      from public.meal_group_posts gp join public.post_media m on m.post_id=gp.post_id and m.kind='photo'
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
      and (select count(*) from public.meal_group_posts m where m.group_id=g.id)>=2
      and (select bool_and(p.deleted_at is null and p.status='ready' and public.photo_screen_allows(p.id,null)) from public.meal_group_posts m join public.posts p on p.id=m.post_id where m.group_id=g.id);
  return result;
end $$;
revoke all on function public.read_meal_share_link(text) from public,anon,authenticated,service_role;
grant execute on function public.read_meal_share_link(text) to service_role;

notify pgrst,'reload schema';
commit;
