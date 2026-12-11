-- AUTHORED ONLY / UNRUN. Reviewed draft on a disposable current-main UTF8 DB.
-- No SQL execution, migration allocation or production authority is conveyed.
begin;
set local statement_timeout='5s';set local lock_timeout='1s';set local client_encoding='UTF8';
do $test$
declare u uuid:=gen_random_uuid(); manager uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); i uuid:=gen_random_uuid(); repeated uuid:=gen_random_uuid(); mext uuid:=gen_random_uuid(); missing uuid:=gen_random_uuid(); second_item uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); c2 uuid:=gen_random_uuid(); rev jsonb; rev2 jsonb; r uuid; groups jsonb; key text; audit_before bigint;
begin
 if current_setting('server_encoding')<>'UTF8' then raise exception 'UTF8 required';end if;
 if public.meal_report_food_identity('12345',u)->>'kind'<>'usda'
 or public.meal_report_food_identity('mext:12345',u)->>'kind'<>'mext'
 or public.meal_report_food_identity('mext:00123',u)->>'key'<>'00123'
 or public.meal_report_food_identity('off:0123456789012',u)->>'kind'<>'off' then raise exception 'Source namespace identity lost';end if;
 if public.meal_report_food_identity('barcode-own:0123456789012',u)=public.meal_report_food_identity('barcode-own:0123456789012',manager) then raise exception 'Personal correction identity crossed owners';end if;
 foreach key in array array[null,'label','estimate:100g','user:drink-tile','unavailable:no_match','mext:bad','0','rice'] loop
  if public.meal_report_food_identity(key,u)->>'state'<>'unresolved' or public.meal_report_food_identity(key,u)->>'key' is not null then raise exception 'Invented record from %',key;end if;
 end loop;
 insert into auth.users(id) values(u),(manager);
 insert into public.profiles(id,handle,role)values(u,'rg-'||u,'user'),(manager,'rg-'||manager,'admin');
 insert into public.posts(id,user_id,status)values(p,u,'ready'),(other,u,'ready');
 insert into public.post_items(id,post_id,name,portion_text,portion_grams,not_eaten_grams,not_eaten_calories)
 values(i,p,'First label','consumed 100 g',100,40,40),(repeated,p,'Duplicate same record','50 g',50,null,null),
 (mext,p,'Same digits different source','50 g',50,null,null),(missing,p,'First label','unknown',null,null,null),(second_item,other,'Renamed same food','50 g',50,null,null);
 insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,source_ref)
 values(i,100,8,15,2,'12345'),(repeated,50,4,7.5,1,'12345'),(mext,50,4,7.5,1,'mext:12345'),(missing,null,null,null,null,null),(second_item,50,4,7.5,1,'12345');
 insert into public.post_comments(id,post_id,author,body)values(c,p,'model','{}'),(c2,other,'model','{}');
 perform set_config('request.jwt.claim.sub',u::text,true);rev:=public.feedback_revision(p);rev2:=public.feedback_revision(other);
 r:=public.record_meal_report(p,gen_random_uuid(),c,rev->>'fingerprint','numbers',i,'high','');
 perform public.record_meal_report(other,gen_random_uuid(),c2,rev2->>'fingerprint','numbers',second_item,'low','');
 -- Total reports fan out to records; duplicate occurrences count once/report.
 perform public.record_meal_report(p,gen_random_uuid(),c,rev->>'fingerprint','numbers',null,'other','');
 if (select snapshot#>>'{items,0,food_record,state}' from public.meal_reports where id=r) is null then raise exception 'Snapshot identity missing';end if;
 if not exists(select 1 from public.meal_reports rr cross join lateral jsonb_array_elements(rr.snapshot->'items') item where rr.id=r and item->>'id'=i::text
 and item->>'calories'='100' and item->>'not_eaten_calories'='40' and item->>'portion_grams'='100' and item->'food_record'->>'key'='12345') then raise exception 'Consumed numbers were deducted twice or provenance lost';end if;
 if (select snapshot->>'nutrition_basis' from public.meal_reports where id=r)<>'consumed_portion'
 or (select snapshot->>'analysis_duration_ms' from public.meal_reports where id=r) is not null
 or (select snapshot->>'free_queue' from public.meal_reports where id=r) is not null then raise exception 'Invented timing/queue/portion basis';end if;
 -- Editing the source record after reporting cannot regroup the earlier flag.
 update public.item_nutrition set source_ref='99999',calories=1 where post_item_id=i;
 perform set_config('request.jwt.claim.sub',manager::text,true);execute 'set local role authenticated';
 begin perform public.meal_report_groups(null);raise exception 'Admin legacy grouping bypass';exception when sqlstate '42501' then null;end;
 execute 'reset role';
 select count(*) into audit_before from public.admin_content_audit;
 execute 'set local role service_role';groups:=public.admin_report_groups(manager,null);execute 'reset role';
 if (select count(*) from public.admin_content_audit)<>audit_before+1
 or (select count(*) from public.admin_content_audit where actor_id=manager and target_id is null and surface='reports'and action='view'and object_id is null)<>1 then raise exception 'Food grouping projection audit mismatch';end if;
 if not exists(select 1 from jsonb_array_elements(groups) g where g->>'days'='7' and g->>'dimension'='food' and g->>'source_kind'='usda' and g->>'identity_state'='resolved' and g->>'key'='12345' and g->>'count'='3')
 or not exists(select 1 from jsonb_array_elements(groups) g where g->>'days'='30' and g->>'dimension'='food' and g->>'source_kind'='mext' and g->>'key'='12345' and g->>'count'='1')
 or not exists(select 1 from jsonb_array_elements(groups) g where g->>'dimension'='food' and g->>'identity_state'='unresolved' and g->>'key' is null and g->>'count'='1') then raise exception 'Cross-meal/namespace/unresolved grouping wrong';end if;
 if exists(select 1 from jsonb_array_elements(groups) g where g->>'dimension'='food' and g->>'key' in (i::text,p::text,second_item::text,other::text,'99999')) then raise exception 'Instance/live source identity used';end if;
 execute 'reset role';
end $test$;
rollback;
