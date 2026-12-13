-- Authored actual-RPC matrix; UNRUN by the source author. All rows roll back.
begin;set local lock_timeout='1s';set local statement_timeout='5s';
create function pg_temp.hidden_fixture()returns table(owner_id uuid,post_id uuid,item_id uuid)language plpgsql as $f$begin
 owner_id:=gen_random_uuid();insert into auth.users(id)values(owner_id);insert into profiles(id,handle)values(owner_id,'hidden-'||owner_id);
 post_id:=public.create_food_post(owner_id,now(),'Fixture food',100,'{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2,"micronutrients":[],"source_ref":"1","record_description":"Source food","record_data_type":"SR Legacy","gtin":"00016000275683","name_ja":"白米"}'::jsonb);
 select i.id into item_id from current_post_items i where i.post_id=hidden_fixture.post_id;return next;end $f$;
create function pg_temp.assert_hidden(p uuid,expected text)returns void language plpgsql as $f$declare actual text;begin
 select n.name_ja into actual from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=p;
 if not found or actual is distinct from expected then raise exception 'Hidden key mismatch';end if;end $f$;
do $matrix$
declare f record;p uuid;s uuid;j uuid;c uuid;photo uuid;fresh uuid;mode integer;kind text;structured boolean;n jsonb;items jsonb;expected text;
 base jsonb:='{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2,"micronutrients":[],"source_ref":"1","record_description":"Source food","record_data_type":"SR Legacy"}';
 message jsonb:='{"code":"mealSummary","values":{"kind":"consumed","totals":{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2},"approximations":[],"unavailable":[]}}';
 prior jsonb;
begin
 -- Pure helper boundary: type, Unicode trim, exact UTF16 units, supplementary script.
 if read_item_name_ja('"　白米　"'::jsonb)is distinct from '白米' or read_item_name_ja('"ASCII"'::jsonb)is not null or read_item_name_ja('{"name":"白米"}'::jsonb)is not null or read_item_name_ja('null'::jsonb)is not null then raise exception 'Normalizer type/trim';end if;
 if read_item_name_ja(to_jsonb(repeat('白',158)||'😀'))is null or read_item_name_ja(to_jsonb(repeat('白',159)||'😀'))is not null or read_item_name_ja(to_jsonb(repeat(U&'\+020000',80)))is null or read_item_name_ja(to_jsonb(repeat(U&'\+020000',81)))is not null then raise exception 'Normalizer UTF16';end if;
 -- Fresh creator and central upsert: only explicit valid key persists; omit/null clear.
 for mode in 0..2 loop
  select *into f from pg_temp.hidden_fixture();n:=base;expected:=null;
  if mode=0 then n:=n||'{"name_ja":"納豆"}';expected:='納豆';elsif mode=1 then n:=n||'{"name_ja":null}';end if;
  p:=public.create_food_post(f.owner_id,now(),'New food',100,n);perform pg_temp.assert_hidden(p,expected);
  select to_jsonb(x)-'name_ja'into prior from item_nutrition x where post_item_id=f.item_id;
  perform public.write_item_nutrition(f.item_id,n);perform pg_temp.assert_hidden(f.post_id,expected);
  if(select to_jsonb(x)-'name_ja'from item_nutrition x where post_item_id=f.item_id)is distinct from prior then raise exception 'Central altered other facts';end if;
 end loop;
 -- Both initial overloads (text delegates to central; JSONB is a direct writer).
 foreach structured in array array[false,true] loop
  for mode in 0..2 loop
   select *into f from pg_temp.hidden_fixture();n:=base;expected:=null;
   if mode=0 then n:=n||'{"name_ja":"白米"}';expected:='白米';elsif mode=1 then n:=n||'{"name_ja":null}';end if;
   items:=jsonb_build_array(jsonb_build_object('name','Rice','portion_grams',100,'nutrition',n));
   insert into posts(user_id,status)values(f.owner_id,'processing')returning id into p;
   if structured then perform public.persist_analysis_initial(p,items,message);else perform public.persist_analysis_initial(p,items,'Fixture summary'::text);end if;
   perform pg_temp.assert_hidden(p,expected);
  end loop;
 end loop;
 -- Live/saved copies preserve keys independently of NULL resolution; legacy saved omission remains NULL.
 select *into f from pg_temp.hidden_fixture();perform set_config('request.jwt.claims',jsonb_build_object('sub',f.owner_id,'role','authenticated')::text,true);
 p:=public.copy_owned_post(f.post_id,now());perform pg_temp.assert_hidden(p,'白米');
 s:=public.save_meal_from_post(f.post_id,'Hidden fixture');p:=public.copy_owned_saved_meal(s,now());perform pg_temp.assert_hidden(p,'白米');
 if exists(select 1 from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=p and n.resolution is not null)then raise exception 'Key must not require resolution';end if;
 update saved_meals target set items=jsonb_build_array(jsonb_set(target.items->0,'{nutrition}',(target.items#>'{0,nutrition}')-'name_ja'))where target.id=s;
 p:=public.copy_owned_saved_meal(s,now());perform pg_temp.assert_hidden(p,null);
 -- Serializer keeps legacy EN/NULL JSON shape, without a newly added null field.
 update item_nutrition set name_ja=null where post_item_id=f.item_id;p:=public.copy_owned_post(f.post_id,now());perform pg_temp.assert_hidden(p,null);perform public.save_meal_from_post(f.post_id,'Hidden fixture');
 if(select(target.items#>'{0,nutrition}')?'name_ja'from saved_meals target where target.id=s)then raise exception 'Legacy saved JSON gained null key';end if;
 -- Portion retains absent key; fresh rename and explicit null never inherit.
 for mode in 0..3 loop
  select *into f from pg_temp.hidden_fixture();if mode=3 then update item_nutrition set name_ja=null where post_item_id=f.item_id;end if;n:=base;if mode=2 then n:=n||'{"name_ja":null}';end if;
  fresh:=public.edit_post_item_with_nutrition(f.post_id,f.owner_id,case when mode=1 then 'rename'else 'portion'end,f.item_id,case when mode=1 then 'Changed food'else 'Fixture food'end,120,null,n);
  if(select name_ja from item_nutrition where post_item_id=fresh)is distinct from(case when mode=0 then '白米'else null end)then raise exception 'Edit inherited stale key';end if;
 end loop;
 -- All eight retained/new correction, photo, remainder and rebuild typed writers.
 foreach structured in array array[false,true] loop
  foreach kind in array array['comment','photo','remainder','rebuild'] loop
   for mode in 0..4 loop
    select *into f from pg_temp.hidden_fixture();if mode=4 then update item_nutrition set name_ja=null where post_item_id=f.item_id;end if;j:=gen_random_uuid();n:=base;
    if mode=1 then n:=n||'{"name_ja":"納豆"}';elsif mode=2 then n:=n||'{"name_ja":null}';end if;
    items:=jsonb_build_array(jsonb_build_object('name',case when mode=3 then 'Changed food'else 'Fixture food'end,'portion_grams',100,'portion_text','100 g','supersedes',f.item_id,'old_id',f.item_id,'not_eaten_grams',0,'nutrition',n));
    insert into jobs(id,post_id,kind,status,payload)values(j,f.post_id,case when kind='remainder'then'remainder'when kind='rebuild'then'recompute'else'correct'end,'running','{"post_ownership":true,"correction_from_sequence":0,"correction_pending_ids":[],"photo_added":true,"reason":"media_removed"}');
    update posts set active_job_id=j where id=f.post_id;
    if kind='comment' then
     insert into post_comments(post_id,author,body)values(f.post_id,'user','Fixture correction')returning id into c;
     update jobs set payload=payload||jsonb_build_object('correction_pending_ids',jsonb_build_array(c))where id=j;
     if structured then perform public.persist_correction(f.post_id,j,array[f.item_id],c,items,message);else perform public.persist_correction(f.post_id,j,array[f.item_id],c,items,'Fixture summary'::text);end if;
    elsif kind='photo' then
     if structured then perform public.persist_photo_correction(f.post_id,j,array[f.item_id],items,message,null);else perform public.persist_photo_correction(f.post_id,j,array[f.item_id],items,'Fixture summary'::text,null);end if;
    elsif kind='remainder' then
     items:=jsonb_set(items,'{0,leftovers_snapshot}','true'::jsonb);
     insert into post_media(post_id,storage_path,kind,not_eaten,position)values(f.post_id,f.owner_id||'/'||f.post_id||'/1.jpg','photo',true,1)returning id into photo;
     update jobs set payload=payload||jsonb_build_object('remainder_photo_id',photo)where id=j;
     if structured then perform public.apply_post_remainder(f.post_id,j,photo,array[f.item_id],items,message);else perform public.apply_post_remainder(f.post_id,j,photo,array[f.item_id],items,'Fixture summary'::text);end if;
    else
     if structured then perform public.persist_removed_rebuild(f.post_id,j,array[f.item_id],'{}'::uuid[],'{}'::uuid[],items,message);else perform public.persist_removed_rebuild(f.post_id,j,array[f.item_id],'{}'::uuid[],'{}'::uuid[],items,'Fixture summary'::text);end if;
    end if;
    expected:=case when mode=1 then '納豆'when mode=2 or mode=4 or(mode=3 and kind<>'remainder')then null else '白米'end;
    perform pg_temp.assert_hidden(f.post_id,expected);
    if(select name_ja from item_nutrition where post_item_id=f.item_id)is distinct from(case when mode=4 then null else '白米'end)then raise exception 'Historical key changed';end if;
   end loop;
  end loop;
 end loop;
 -- Both barcode overloads are fresh: supplied key wins, absent/null does not copy old.
 foreach structured in array array[false,true] loop
  for mode in 0..2 loop
   select *into f from pg_temp.hidden_fixture();n:=base;expected:=null;
   if mode=0 then n:=n||'{"name_ja":"納豆"}';expected:='納豆';elsif mode=1 then n:=n||'{"name_ja":null}';end if;
   if structured then fresh:=public.correct_barcode_item(f.post_id,f.owner_id,'00016000275683','Changed food',100,'g',n,'{"code":"productCorrected","values":{"name":"Changed food"}}'::jsonb);
   else fresh:=public.correct_barcode_item(f.post_id,f.owner_id,'00016000275683','Changed food',100,'g',n);end if;
   perform pg_temp.assert_hidden(f.post_id,expected);
  end loop;
 end loop;
end $matrix$;
-- The seventeenth nutrition path: in-place saved-copy repair, same identity.
do $repair$
declare u uuid;p uuid;i uuid;o uuid;before jsonb;n jsonb;rows jsonb;mode integer;
begin for mode in 0..3 loop
 u:=gen_random_uuid();p:=gen_random_uuid();i:=gen_random_uuid();o:=gen_random_uuid();insert into auth.users(id)values(u);insert into profiles(id,handle)values(u,'hidden-copy-'||u);
 insert into posts(id,user_id,status,eaten_at,analysis_initialized_at)values(p,u,'ready',now()-interval'1hour',now());
 insert into post_items(id,post_id,name,portion_text,portion_grams,source)values(i,p,'Coffee, cup','240 ml',240,'user');
 insert into item_nutrition(post_item_id,calories,micronutrients,source_ref,name_ja)values(i,2,'[]','user:drink-tile','コーヒー');
 insert into copy_post_operations(operation_id,user_id,source_id,saved,eaten_at,post_id)select o,u,gen_random_uuid(),true,eaten_at,id from posts where id=p;
 if mode=3 then update item_nutrition set name_ja=null where post_item_id=i;end if;before:=public.saved_copy_repair_snapshot(p,u);
 n:='{"calories":2.4,"protein_g":0,"carbs_g":0,"fat_g":0,"fibre_g":0,"sugar_g":0,"sodium_mg":0,"source_ref":"user:drink-tile","micronutrients":[]}';
 if mode=1 then n:=n||'{"name_ja":null}';elsif mode=2 then n:=n||'{"name_ja":"珈琲"}';end if;
 rows:=jsonb_build_array(jsonb_build_object('post_item_id',i,'name','Coffee, cup','nutrition',n,'intake',jsonb_build_object('kind','caffeine','amount',95,'ml',240,'label','Coffee, cup')));
 perform public.repair_saved_copy(p,u,before,'[{"label":"Coffee, cup","ml":240,"amount":7}]',rows);
 perform pg_temp.assert_hidden(p,case when mode=0 then 'コーヒー'when mode=2 then '珈琲'else null end);
end loop;end $repair$;
rollback;
