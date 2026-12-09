create temp table nutrition_fixture as select gen_random_uuid() u,gen_random_uuid() old_post,gen_random_uuid() new_post,gen_random_uuid() rematch_post,gen_random_uuid() job,
 '{"calories":130,"protein_g":2.7,"carbs_g":28,"fat_g":0.3,"fibre_g":0.4,"sugar_g":0.1,"sodium_mg":1,"micronutrients":[{"nutrientId":1089,"value":0.2,"unitName":"MG","basis":"portion"}],"source_ref":"7","food_category":"Cereal Grains and Pasta","record_description":"Rice, white, cooked","record_data_type":"SR Legacy","resolution":{"source":"selected","name":"Rice","matcherVersion":"fdc-reference-v9","reference":"7"}}'::jsonb nutrition;
insert into auth.users(id)select u from nutrition_fixture;
insert into profiles(id,handle)select u,'nutrition-fixture-'||u from nutrition_fixture;
insert into posts(id,user_id,status)select v.id,f.u,'processing' from nutrition_fixture f cross join lateral(values(f.old_post),(f.new_post),(f.rematch_post))v(id);
select persist_analysis_initial(old_post,jsonb_build_array(jsonb_build_object('name','Rice','portion_grams',100,'nutrition',nutrition)),'Rice'::text)from nutrition_fixture;
create temp table nutrition_before as select to_jsonb(n)-'post_item_id' data from nutrition_fixture f join post_items i on i.post_id=f.old_post join item_nutrition n on n.post_item_id=i.id;
-- Restore the exact installed fresh writer saved before the legacy body was used.
select definition from nutrition_installed_writer \gexec
select persist_analysis_initial(new_post,jsonb_build_array(jsonb_build_object('name','Rice','portion_grams',100,'nutrition',nutrition)),'Rice'::text)from nutrition_fixture;
insert into post_items(post_id,name,source,portion_grams)select rematch_post,'Rice','model',100 from nutrition_fixture;
insert into item_nutrition(post_item_id,calories,source_ref)select i.id,1,'999' from nutrition_fixture f join post_items i on i.post_id=f.rematch_post;
insert into jobs(id,post_id,kind,status,payload)select job,rematch_post,'recompute','running','{"operator":"rematch"}'::jsonb from nutrition_fixture;
update posts p set active_job_id=f.job from nutrition_fixture f where p.id=f.rematch_post;
select persist_operator_rematch(f.rematch_post,f.job,array[i.id],jsonb_build_array(f.nutrition||jsonb_build_object('post_item_id',i.id,'portion_grams',100)))from nutrition_fixture f join post_items i on i.post_id=f.rematch_post;
do $test$ declare old_row jsonb;fresh_row jsonb;rematched_row jsonb;role_name text;
begin
 select data into strict old_row from nutrition_before;
 select to_jsonb(n)-'post_item_id' into strict fresh_row from nutrition_fixture f join post_items i on i.post_id=f.new_post join item_nutrition n on n.post_item_id=i.id;
 select to_jsonb(n)-'post_item_id' into strict rematched_row from nutrition_fixture f join post_items i on i.post_id=f.rematch_post join item_nutrition n on n.post_item_id=i.id;
 if fresh_row is distinct from old_row then raise exception 'Fresh nutrition changed across 0106';end if;
 if rematched_row is distinct from fresh_row then raise exception 'Rematch nutrition facts differ from fresh analysis';end if;
 if rematched_row->>'record_description' is distinct from 'Rice, white, cooked' or rematched_row->>'record_data_type' is distinct from 'SR Legacy' or rematched_row->'resolution' is distinct from (select nutrition->'resolution' from nutrition_fixture) then raise exception 'Rematch metadata missing';end if;
 foreach role_name in array array['anon','authenticated','service_role'] loop
  if has_function_privilege(role_name,'public.write_item_nutrition(uuid,jsonb)','execute') then raise exception 'Private helper exposed to %',role_name;end if;
 end loop;
end $test$;
