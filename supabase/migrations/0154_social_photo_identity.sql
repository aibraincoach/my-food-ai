-- The ordered card can move a photo to another slot without changing its address.
-- Public and capability-link addresses retain their existing contracts.
create or replace function public.read_social_cards(
  p_post_id uuid default null,p_before_eaten timestamptz default null,
  p_before_id uuid default null,p_limit integer default 20,p_author_handle text default null
) returns setof jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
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
            and meal.status='ready' and meal.deleted_at is null
            and public.can_view_post(meal.id)
        union all
        select meal.id,meal.eaten_at from public.follows f
          join public.posts meal on meal.user_id=f.followee_id
          where p_post_id is null and f.follower_id=public.joined_uid() and f.status='accepted'
            and (p_author_handle is null or meal.user_id=filter_author)
            and meal.status='ready' and meal.deleted_at is null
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
    'photos',coalesce((select jsonb_agg(jsonb_build_object(
      'url',case when meal.visibility='everyone' then '/p/'||m.id::text||'_'||m.photo_secret||'_v2_1080.webp'
        else '/api/social/photo/'||m.id::text||'_v2_1080.webp' end,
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
    where meal.id=any(authorized_ids) order by meal.eaten_at desc,meal.id desc;
end $$;

create or replace function public.meal_share_details(p_id uuid) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('code',p.share_code,'visibility',p.visibility,'owner',p.user_id=auth.uid(),'caption',p.caption,
    'caption_no_name',public.hide_shared_handle(p.caption,coalesce(pr.handle,'')),
    'food_names',coalesce((select jsonb_agg(x.name)from(select i.name from public.current_post_items i where i.post_id=p.id order by i.created_at,i.id limit 200)x),'[]'::jsonb),
    'food_names_no_name',coalesce((select jsonb_agg(public.hide_shared_handle(x.name,coalesce(pr.handle,'')))from(select i.name from public.current_post_items i where i.post_id=p.id order by i.created_at,i.id limit 200)x),'[]'::jsonb),
    'has_photo',first_photo.id is not null,
    'photo_url',case when p.user_id=auth.uid() and first_photo.id is not null then
      '/api/social/photo/'||first_photo.id::text||'_v2_1080.webp' end)
  from public.posts p left join public.profiles pr on pr.id=p.user_id
  left join lateral (
    select m.id from public.post_media m where m.post_id=p.id and m.kind='photo' order by m.position,m.id limit 1
  ) first_photo on true
  where p.id=p_id and p.status='ready'
    and p.deleted_at is null and public.can_view_post(p.id)
$$;
