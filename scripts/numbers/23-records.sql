-- One page of at most 200 posts or saved meals; cursors remain private to the reader.
with meal_page as materialized (
 select p.user_id,p.id from public.posts p
 where :'kind' = 'meal' and p.status='ready' and p.deleted_at is null
 and (:'last_user'::uuid is null or (p.user_id,p.id) > (:'last_user'::uuid,:'last_id'::uuid))
 order by p.user_id,p.id limit 200
), saved_page as materialized (
 select s.user_id,s.id from public.saved_meals s
 where :'kind' = 'saved' and (:'last_user'::uuid is null or (s.user_id,s.id) > (:'last_user'::uuid,:'last_id'::uuid))
 order by s.user_id,s.id limit 200
), page_ids as (
 select * from meal_page union all select * from saved_page
), foods as (
  select 'meal' as kind, p.user_id, p.id as meal_id, i.id as item_id, i.name, i.portion_grams as grams, n.calories,
         n.source_ref, n.food_category, case when jsonb_typeof(n.micronutrients)='array' then n.micronutrients else '[]'::jsonb end as micro, i.created_at as at
  from meal_page p
  join public.post_items i on i.post_id = p.id and i.superseded_at is null
  left join public.item_nutrition n on n.post_item_id = i.id
  union all
  select 'saved', s.user_id, s.id, null::uuid, e.food->>'name',
         case when jsonb_typeof(e.food->'portion_grams') = 'number' then (e.food->>'portion_grams')::numeric end,
         case when jsonb_typeof(e.food->'nutrition'->'calories') = 'number' then (e.food->'nutrition'->>'calories')::numeric end,
         e.food->'nutrition'->>'source_ref', e.food->'nutrition'->>'food_category',
         case when jsonb_typeof(e.food->'nutrition'->'micronutrients') = 'array' then e.food->'nutrition'->'micronutrients' else '[]'::jsonb end,
         s.created_at + make_interval(secs => e.position)
  from saved_page page join public.saved_meals s on s.id=page.id
  cross join lateral jsonb_array_elements(case when jsonb_typeof(s.items) = 'array' then s.items else '[]'::jsonb end) with ordinality e(food, position)
  where jsonb_typeof(e.food) = 'object' and e.food->>'name' is not null
), needed_ids as materialized (
  select distinct source_ref as fdc_id from foods where source_ref ~ '^[1-9][0-9]*$'
), cache_foods as (
  -- query is the fdc_cache PRIMARY KEY. Do not expand the shared search cache.
  select c.response->'payload'->>'fdcId' as fdc_id,
         c.response->'payload'->>'description' as description
  from public.fdc_cache c
  where c.query = any(array(select 'fdc-detail-v2:' || fdc_id from needed_ids))
)
, records as (select f.user_id,f.meal_id,f.at,j.food_group as mext_group,json_build_object(

  'kind', f.kind, 'account', left(f.user_id::text, 8), 'meal', left(f.meal_id::text, 8), 'item', left(f.item_id::text, 8),
  'name', f.name, 'grams', round(f.grams, 1), 'kcal', round(f.calories, 1),
  'kcal_per_100g', case when f.grams > 0 and f.calories is not null then round(f.calories / f.grams * 100, 1) end,
  'record', f.source_ref, 'category', f.food_category,
  'how', case when f.source_ref ~ '^mext:[0-9]{5}$' then 'mext' else coalesce((select m->'approximation'->>'kind' from jsonb_array_elements(f.micro) m
                   where m->'approximation'->>'kind' in ('closest', 'estimate') limit 1),
                  case when f.source_ref ~ '^(barcode(-own)?:|off:|label|user:)' then 'own' when f.source_ref ~ '^([1-9][0-9]*$|uk:|canada:)' then 'match' else 'none' end) end,
  'detail_available', cf.description is not null or t.name is not null or j.name_en is not null,
  'description_source', case when j.name_en is not null then 'detail' when a.basis is not null then 'basis' when cf.description is not null or t.name is not null then 'detail' else 'none' end,
  'description', case when f.source_ref ~ '^mext:[0-9]{5}$' then j.name_en else coalesce(a.basis, cf.description, t.name) end) as row
from foods f
left join lateral (select m->'approximation'->>'basis' as basis from jsonb_array_elements(f.micro) m
                   where m->'approximation'->>'kind' = 'closest' limit 1) a on true
left join cache_foods cf on cf.fdc_id = f.source_ref
left join public.jp_foods j on f.source_ref='mext:' || j.food_number
-- Records of our own food tables. USDA's keep their plain number, whichever of its three tables holds them.
left join lateral (select r.name from public.reference_foods r where (r.food_table in ('usda-foundation','usda-fndds','usda-sr') and r.record=f.source_ref)
  or (r.food_table in ('uk','canada') and f.source_ref=r.food_table||':'||r.record) limit 1) t on true
)
select json_build_object(
 'kind', :'kind',
 'count', (select count(*) from page_ids),
 'cursor', (select json_build_array(user_id,id) from page_ids order by user_id desc,id desc limit 1),
 'rows', coalesce((select json_agg(json_build_object('order',json_build_array(user_id,meal_id,extract(epoch from at)),'row',case when row->>'record' ~ '^mext:[0-9]{5}$' then (row::jsonb || jsonb_build_object('mext_group',mext_group))::json else row end) order by user_id,meal_id,at) from records),'[]'::json));
