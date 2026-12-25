-- #1960, #1985: a meal's numbers can come from the UK and Canadian tables as well as USDA and Japan's.
-- Every rule that names the allowed sources learns the two new forms, uk:<code> and canada:<code>. No row changes.
-- The rules are added unchecked: each is wider than the one it replaces, so no stored row can break it, and no table is read.
begin;
set local lock_timeout='1s';
set local statement_timeout='30s';
alter table public.item_nutrition drop constraint item_nutrition_resolution_check;
alter table public.item_nutrition add constraint item_nutrition_resolution_check check (
 resolution is null or coalesce((jsonb_typeof(resolution)='object' and resolution ?& array['source','name','matcherVersion','reference']
 and jsonb_typeof(resolution->'source')='string' and jsonb_typeof(resolution->'name')='string'
 and jsonb_typeof(resolution->'matcherVersion')='string' and jsonb_typeof(resolution->'reference')='string'
 and resolution->>'source' in ('selected','copied') and length(trim(resolution->>'name')) between 1 and 500
 and length(resolution->>'matcherVersion') between 1 and 128
 and resolution->>'reference' ~ '^([1-9][0-9]*|mext:[0-9]{5}|uk:[0-9A-Za-z-]{1,20}|canada:[0-9]{1,20})$' and length(resolution::text)<=2048),false)
) not valid;
alter table public.item_nutrition drop constraint item_record_fdc_source;
alter table public.item_nutrition add constraint item_record_fdc_source check (record_description is null or (source_ref ~ '^([0-9]+|mext:[0-9]{5}|uk:[0-9A-Za-z-]{1,20}|canada:[0-9]{1,20})$') is true) not valid;
alter table public.model_calls drop constraint model_calls_reference_ref_check;
alter table public.model_calls add constraint model_calls_reference_ref_check check (
  reference_ref is null or (kind in ('fdc','mext') and fdc_id is null and error is null
    and reference_ref ~ '^(mext:[0-9]{5}|uk:[0-9A-Za-z-]{1,20}|canada:[0-9]{1,20})$')) not valid;

create or replace function public.meal_report_food_identity(p_ref text,p_owner uuid) returns jsonb
language sql immutable security invoker set search_path=public,pg_temp as $$
 select case
 when p_ref ~ '^[1-9][0-9]*$' then jsonb_build_object('state','resolved','kind','usda','key',p_ref)
 when p_ref ~ '^mext:[0-9]{5}$' then jsonb_build_object('state','resolved','kind','mext','key',substring(p_ref from 6))
 when p_ref ~ '^uk:[0-9A-Za-z-]{1,20}$' then jsonb_build_object('state','resolved','kind','uk','key',substring(p_ref from 4))
 when p_ref ~ '^canada:[0-9]{1,20}$' then jsonb_build_object('state','resolved','kind','canada','key',substring(p_ref from 8))
 when p_ref ~ '^off:[0-9]{8,14}$' then jsonb_build_object('state','resolved','kind','off','key',substring(p_ref from 5))
 -- barcode_corrections is unique(gtin,user_id), not globally unique by GTIN.
 when p_ref ~ '^barcode-own:[0-9]{8,14}$' and p_owner is not null then
 jsonb_build_object('state','resolved','kind','barcode_own','key',p_owner::text||':'||substring(p_ref from 13))
 else jsonb_build_object('state','unresolved','key',null,'kind',case
 when p_ref is null then 'unrecorded'
 when p_ref ~ '^barcode-own:' then 'barcode_own'
 when p_ref ~ '^off:' then 'off'
 when p_ref ~ '^mext:' then 'mext'
 when p_ref ~ '^[0-9]+$' then 'usda'
 when p_ref ~ '^estimate:' then 'estimate'
 when p_ref='label' or p_ref ~ '^label:' then 'label'
 when p_ref ~ '^user:' then 'entered'
 when p_ref ~ '^recipe:' then 'recipe'
 when p_ref ~ '^unavailable:' then 'unavailable'
 else 'unrecorded' end) end
$$;

notify pgrst, 'reload schema';
commit;
