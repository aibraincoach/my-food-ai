begin;
do $$ begin
 if has_function_privilege('anon','public.write_identification_facts(uuid,uuid,text,text,boolean,boolean)','execute') or has_function_privilege('authenticated','public.write_identification_facts(uuid,uuid,text,text,boolean,boolean)','execute') or has_function_privilege('service_role','public.write_identification_facts(uuid,uuid,text,text,boolean,boolean)','execute') then raise exception 'Private fact writer exposed';end if;
 if has_function_privilege('anon','public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text,jsonb)','execute') or has_function_privilege('authenticated','public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text,jsonb)','execute') or not has_function_privilege('service_role','public.persist_food_removal_rebuild(uuid,uuid,uuid[],uuid[],uuid[],jsonb,text,jsonb)','execute') then raise exception 'Removal entry grants changed';end if;
end $$;
do $test$
declare u uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); a uuid; b uuid; c uuid; leftover uuid; j uuid; j2 uuid; added uuid; expected uuid[]; added_base jsonb; food_ids uuid[]; base jsonb; item jsonb; result boolean;
begin
 insert into auth.users(id)values(u),(stranger);insert into public.profiles(id,handle)values(u,'remove-'||u),(stranger,'other-'||stranger);
 insert into public.posts(id,user_id,caption,status,identify_model,identify_host)values(p,u,'Three-photo meal','ready','meta-models/muse-spark-open-1026','baseten');
 insert into public.post_media(post_id,kind,not_eaten,storage_path,position,width,height)values(p,'photo',false,u||'/'||p||'/0.jpg',0,320,240) returning id into a;
 insert into public.post_media(post_id,kind,not_eaten,storage_path,position,width,height)values(p,'photo',false,u||'/'||p||'/1.jpg',1,320,240) returning id into b;
 insert into public.post_media(post_id,kind,not_eaten,storage_path,position,width,height)values(p,'photo',false,u||'/'||p||'/2.jpg',2,320,240) returning id into c;
 insert into public.post_media(post_id,kind,not_eaten,storage_path,position,width,height)values(p,'photo',true,u||'/'||p||'/3.jpg',3,320,240) returning id into leftover;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',stranger,'role','authenticated')::text,true);
 if public.remove_post_media(b) then raise exception 'Other owner removed food photo';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 if not public.remove_post_media(b) then raise exception 'Owner could not remove middle food photo';end if;
 if exists(select 1 from public.post_media where id=b) or (select count(*) from public.post_media where post_id=p and not not_eaten)<>2 then raise exception 'Wrong photo membership';end if;
 select id into j from public.jobs where post_id=p and payload->>'food_photo_removed'='true';
 if j is null then raise exception 'Fresh food reanalysis was not queued';end if;
 if not exists(select 1 from public.jobs where kind='media_cleanup' and payload->>'removed_media_id'=b::text and jsonb_array_length(payload->'paths')=2) then raise exception 'Exact cleanup not queued';end if;
 update public.jobs set status='running',payload=payload||'{"post_ownership":true}'::jsonb where id=j;
 update public.posts set active_job_id=j where id=p;
 select array_agg(id order by id) into food_ids from public.post_media where post_id=p and kind='photo' and not not_eaten;
 item:=jsonb_build_object('name','Retained food','portion_grams',100,'portion_text','100 g','box',null,'mask_path',null,'nutrition',jsonb_build_object('calories',100,'protein_g',5,'carbs_g',10,'fat_g',2,'fibre_g',0,'sugar_g',0,'sodium_mg',0,'micronutrients','[]'::jsonb,'source_ref','123'));
 base:=jsonb_build_object('rows',jsonb_build_array(item),'food_photo_ids',to_jsonb(food_ids),'identification',jsonb_build_object('model','muse-spark-1.3','host','meta','openFailed',OPEN_FAILED,'isLabel',false));
 begin perform public.persist_food_removal_rebuild(p,j,'{}','{}',array[leftover],jsonb_build_array(item),'Missing facts.',base-'identification');raise exception 'Missing identification was accepted';exception when sqlstate '22023' then null;end;
 begin perform public.persist_food_removal_rebuild(p,gen_random_uuid(),'{}','{}',array[leftover],jsonb_build_array(item),'Removed food.',base);raise exception 'Unowned job accepted';exception when sqlstate 'PT409' then null;end;
 -- Invalid identification fails after the existing nutrition call, rolling the entire revision back.
 begin
  perform public.persist_food_removal_rebuild(p,j,'{}','{}',array[leftover],jsonb_build_array(item),'Invalid facts.',jsonb_set(base,'{identification}',jsonb_build_object('model','meta-models/muse-spark-open-1026','host','baseten','isLabel',false,'openFailed',true)));
  raise exception 'Invalid fallback fact was accepted';
 exception when sqlstate '22023' then null;end;
 if exists(select 1 from public.current_post_items where post_id=p)
 or (select removal_analysis_base from public.posts where id=p) is not null
 or (select identify_host from public.posts where id=p) is distinct from 'baseten'
 or exists(select 1 from public.jobs where id=j and payload->>'removal_rebuilt'='true') then raise exception 'Rejected identification leaked a partial revision';end if;
 result:=public.persist_food_removal_rebuild(p,j,'{}','{}',array[leftover],jsonb_build_array(item),'Removed food.',base);
 if not result or (select removal_analysis_base from public.posts where id=p) is distinct from base then raise exception 'Base not committed with final rows';end if;
 if (select identify_model from public.posts where id=p) is distinct from 'muse-spark-1.3' or (select identify_host from public.posts where id=p) is distinct from 'meta' or (select open_identify_failed from public.posts where id=p) is distinct from OPEN_FAILED then raise exception 'Fresh removal identification facts were not committed';end if;
 if (select count(*) from public.current_post_items where post_id=p)<>1 then raise exception 'Wrong rebuilt foods';end if;
 if public.persist_food_removal_rebuild(p,j,'{}','{}',array[leftover],jsonb_build_array(item),'Removed food.',jsonb_set(base,'{identification,openFailed}',to_jsonb(not OPEN_FAILED))) then raise exception 'Rebuild retry duplicated revision';end if;
 if (select removal_analysis_base from public.posts where id=p) is distinct from base or (select open_identify_failed from public.posts where id=p) is distinct from OPEN_FAILED then raise exception 'No-op replay overwrote base or facts';end if;
end $test$;
rollback;
