begin;set local lock_timeout='1s';set local statement_timeout='5s';
do $guard$ begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.persist_analysis_initial(uuid,jsonb,text)')) is distinct from '098b1ad60bc2529b31de043bf023b2d1'
 or (select md5(prosrc) from pg_proc where oid=to_regprocedure('public.persist_operator_rematch(uuid,uuid,uuid[],jsonb)')) is distinct from 'ae56838f664e2d162b679537c5a19564' then raise exception '0096 rollback refuses changed writers';end if;
end $guard$;
CREATE OR REPLACE FUNCTION public.persist_analysis_initial(p_post_id uuid, p_items jsonb, p_summary text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_item jsonb;
  v_item_id uuid;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'persist_analysis: items must be an array';
  end if;
  if p_summary is null then
    raise exception 'persist_analysis: summary is required';
  end if;

  -- Serialize retries for this post, including the first-comment check.
  perform 1 from public.posts where id = p_post_id for update;
  if not found then
    raise exception 'persist_analysis: post not found';
  end if;

  -- Nutrition is deleted by its ON DELETE CASCADE foreign key. Historical
  -- versions and user/correction replacements must survive an analysis retry.
  delete from public.post_items
  where post_id = p_post_id and source = 'model'
    and supersedes is null and superseded_at is null;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_item) <> 'object'
      or jsonb_typeof(v_item -> 'nutrition') is distinct from 'object' then
      raise exception 'persist_analysis: each item requires nutrition';
    end if;

    insert into public.post_items (
      post_id, name, portion_text, portion_grams, box, mask_path, confidence, source
    ) values (
      p_post_id, v_item ->> 'name', v_item ->> 'portion_text',
      (v_item ->> 'portion_grams')::numeric, nullif(v_item -> 'box', 'null'::jsonb),
      v_item ->> 'mask_path', (v_item ->> 'confidence')::numeric, 'model'
    ) returning id into v_item_id;

    insert into public.item_nutrition(
      post_item_id, calories, protein_g, carbs_g, fat_g, fibre_g, sugar_g,
      sodium_mg, micronutrients, source_ref,food_category
    ,record_description,record_data_type,resolution)
  values (
      v_item_id,
      (v_item #>> '{nutrition,calories}')::numeric,
      (v_item #>> '{nutrition,protein_g}')::numeric,
      (v_item #>> '{nutrition,carbs_g}')::numeric,
      (v_item #>> '{nutrition,fat_g}')::numeric,
      (v_item #>> '{nutrition,fibre_g}')::numeric,
      (v_item #>> '{nutrition,sugar_g}')::numeric,
      (v_item #>> '{nutrition,sodium_mg}')::numeric,
      coalesce(nullif(v_item #> '{nutrition,micronutrients}', 'null'::jsonb), '[]'::jsonb),
      v_item #>> '{nutrition,source_ref}', v_item #>> '{nutrition,food_category}'
    ,
   v_item#>>'{nutrition,record_description}', v_item#>>'{nutrition,record_data_type}',
   nullif(v_item#>'{nutrition,resolution}','null'::jsonb));
  end loop;

  insert into public.post_comments (post_id, author, body)
  select p_post_id, 'model', p_summary
  where not exists (
    select 1 from public.post_comments where post_id = p_post_id and author = 'model'
  );

  update public.posts set status = 'ready' where id = p_post_id;
end;
$function$;
drop function public.persist_operator_rematch(uuid,uuid,uuid[],jsonb);
drop function public.write_item_nutrition(uuid,jsonb);
notify pgrst,'reload schema';
commit;
