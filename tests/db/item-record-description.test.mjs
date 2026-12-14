import path from 'node:path';
import {tmpdir} from 'node:os';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import{spawnSync}from'node:child_process';
const summary=`'{"code":"mealSummary","values":{"kind":"consumed","totals":{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2},"approximations":[],"unavailable":[]}}'::jsonb`;
// Exercise current installed-schema behavior. Historical0087 rollout replay was
// removed once its writers and prerequisites were superseded on main.
function sql(text){
 const db=process.env.TEST_SQL_DATABASE_URL;
 assert.ok(db&&['127.0.0.1','localhost','[::1]'].includes(new URL(db).hostname),'Disposable local DB required');
 const dir=fs.mkdtempSync(path.join(tmpdir(),'mfa-record-sql-')),file=path.join(dir,'case.sql');
 try {
  fs.writeFileSync(file,'begin;'+text+'rollback;',{mode:0o600});
  const r=spawnSync('psql',['-XqAt','--dbname',db,'-v','ON_ERROR_STOP=1','--file',file],{encoding:'utf8',timeout:15000});
  assert.ifError(r.error);return r;
 }finally{fs.unlinkSync(file);fs.rmdirSync(dir);}
}
function check(text){const r=sql(text);assert.equal(r.status,0,r.stderr);}
const helpers=String.raw`
create function pg_temp.record_fixture() returns table(owner_id uuid,post_id uuid,item_id uuid) language plpgsql as $f$
begin
 owner_id:=gen_random_uuid();insert into auth.users(id)values(owner_id);insert into profiles(id,handle)values(owner_id,'record-'||owner_id);
 post_id:=public.create_food_post(owner_id,now(),'Fixture food',100,'{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2,"micronutrients":[],"source_ref":"1","record_description":"Source food","record_data_type":"SR Legacy","gtin":"00016000275683"}'::jsonb);
 select i.id into item_id from public.current_post_items i where i.post_id=record_fixture.post_id;
 return next;
end $f$;
create function pg_temp.assert_record(p uuid,d text,t text) returns void language plpgsql as $f$
declare actual record;
begin
 select n.record_description,n.record_data_type into actual from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p;
 if not found or actual.record_description is distinct from d or actual.record_data_type is distinct from t then raise exception 'Record pair mismatch for fixture';end if;
end $f$;
`;
test('current record constraints reject invalid pairs, lengths and non-FDC or null refs',()=>check(helpers+String.raw`
do $test$ declare f record;candidate jsonb;begin
 select * into f from pg_temp.record_fixture();
 for candidate in select value from jsonb_array_elements(jsonb_build_array(
  jsonb_build_object('source_ref','estimate:x','record_description','Food','record_data_type','SR Legacy'),
  jsonb_build_object('source_ref',null,'record_description','Food','record_data_type','SR Legacy'),
  jsonb_build_object('source_ref','1','record_description','Food','record_data_type',null),
  jsonb_build_object('source_ref','1','record_description',null,'record_data_type','SR Legacy'),
  jsonb_build_object('source_ref','1','record_description',' ','record_data_type','SR Legacy'),
  jsonb_build_object('source_ref','1','record_description',repeat('x',501),'record_data_type','SR Legacy'),
  jsonb_build_object('source_ref','1','record_description','Food','record_data_type',''),
  jsonb_build_object('source_ref','1','record_description','Food','record_data_type',repeat('x',81)))) loop
  begin
   update public.item_nutrition set source_ref=candidate->>'source_ref',record_description=candidate->>'record_description',record_data_type=candidate->>'record_data_type' where post_item_id=f.item_id;
   raise exception 'Invalid record accepted';
  exception when check_violation then null;end;
 end loop;
 update public.item_nutrition set source_ref='0',record_description=repeat('x',500),record_data_type=repeat('x',80) where post_item_id=f.item_id;
 update public.item_nutrition set source_ref='label',record_description=null,record_data_type=null where post_item_id=f.item_id;
end $test$;`));
test('fresh and saved-copy RPCs store the exact pair; old snapshots remain null',()=>check(helpers+String.raw`
do $test$ declare f record;p uuid;s uuid;items jsonb;begin
 select * into f from pg_temp.record_fixture();perform pg_temp.assert_record(f.post_id,'Source food','SR Legacy');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',f.owner_id,'role','authenticated')::text,true);
 p:=public.copy_owned_post(f.post_id,now());perform pg_temp.assert_record(p,'Source food','SR Legacy');
 s:=public.save_meal_from_post(f.post_id,'Fixture snapshot');
 p:=public.copy_owned_saved_meal(s,now());perform pg_temp.assert_record(p,'Source food','SR Legacy');
 update public.saved_meals target set items=jsonb_build_array((target.items->0)||jsonb_build_object('nutrition',(target.items#>'{0,nutrition}')-'record_description'-'record_data_type')) where target.id=s;
 p:=public.copy_owned_saved_meal(s,now());perform pg_temp.assert_record(p,null,null);
 items:='[{"name":"Fresh rice","portion_grams":100,"nutrition":{"calories":100,"protein_g":5,"carbs_g":10,"fat_g":2,"micronutrients":[],"source_ref":"2","record_description":"Fresh matched rice","record_data_type":"Foundation"}}]';
 insert into posts(user_id,status)values(f.owner_id,'processing')returning id into p;
 perform public.persist_analysis_initial(p,items,'Fixture summary'::text);perform pg_temp.assert_record(p,'Fresh matched rice','Foundation');
 insert into posts(user_id,status)values(f.owner_id,'processing')returning id into p;
 perform public.persist_analysis_initial(p,items,`+summary+String.raw`);perform pg_temp.assert_record(p,'Fresh matched rice','Foundation');
 p:=public.edit_post_item_with_nutrition(f.post_id,f.owner_id,'add',null,'New rice',100,null,items#>'{0,nutrition}');
 if (select record_description from public.item_nutrition where post_item_id=p) is distinct from 'Fresh matched rice' then raise exception 'Edit lost fresh record';end if;
end $test$;`));
for(const structured of [false,true])for(const kind of ['comment','photo','remainder','rebuild'])test(`${kind} ${structured?'structured':'text'}: retained same-ref pair survives; changed refs never inherit it`,()=>check(helpers+String.raw`
do $test$ declare f record;mode integer;j uuid;c uuid;photo uuid;n jsonb;items jsonb;actual uuid;begin
 for mode in 0..2 loop
 select * into f from pg_temp.record_fixture();j:=gen_random_uuid();
 n:=jsonb_build_object('calories',100,'protein_g',5,'carbs_g',10,'fat_g',2,'micronutrients','[]'::jsonb,'source_ref',case when mode=0 then '1' else '2' end);
 if mode<2 then n:=n||jsonb_build_object('record_description','New payload food','record_data_type','Foundation');end if;
 items:=jsonb_build_array(jsonb_build_object('name','Fixture food','portion_grams',100,'portion_text','100 g','supersedes',f.item_id,'old_id',f.item_id,'not_eaten_grams',0,'nutrition',n));
 insert into public.jobs(id,post_id,kind,status,payload)values(j,f.post_id,'`+(kind==='remainder'?'remainder':kind==='rebuild'?'recompute':'correct')+String.raw`','running','{"post_ownership":true,"correction_from_sequence":0,"correction_pending_ids":[],"photo_added":true,"reason":"media_removed"}');
 update public.posts set active_job_id=j where id=f.post_id;
 `+(kind==='comment'?String.raw`
 insert into public.post_comments(post_id,author,body)values(f.post_id,'user','Fixture correction')returning id into c;
 update public.jobs set payload=payload||jsonb_build_object('correction_pending_ids',jsonb_build_array(c)) where id=j;
 perform public.persist_correction(f.post_id,j,array[f.item_id],c,items,`+(structured?summary:"'Fixture summary'::text")+');':kind==='photo'?`perform public.persist_photo_correction(f.post_id,j,array[f.item_id],items,${structured?summary:"'Fixture summary'::text"},null);`:kind==='remainder'?String.raw`
 -- #1771: a leftovers photo needs the meal's own food photo first.
 insert into public.post_media(post_id,storage_path,kind,not_eaten,position)values(f.post_id,f.owner_id||'/'||f.post_id||'/0.jpg','photo',false,0);
 insert into public.post_media(post_id,storage_path,kind,not_eaten,position)values(f.post_id,f.owner_id||'/'||f.post_id||'/1.jpg','photo',true,1)returning id into photo;
 update public.jobs set payload=payload||jsonb_build_object('remainder_photo_id',photo)where id=j;
 items:=jsonb_build_array((items->0)||jsonb_build_object('leftovers_snapshot',true));
 perform public.apply_post_remainder(f.post_id,j,photo,array[f.item_id],items,`+(structured?summary:"'Fixture summary'::text")+');':`perform public.persist_removed_rebuild(f.post_id,j,array[f.item_id],'{}'::uuid[],'{}'::uuid[],items,${structured?summary:"'Fixture summary'::text"});`)+String.raw`
 perform pg_temp.assert_record(f.post_id,case when mode=0 then 'Source food' when mode=1 then 'New payload food' else null end,case when mode=0 then 'SR Legacy' when mode=1 then 'Foundation' else null end);
 end loop;
end $test$;`));
for(const structured of [false,true])test('barcode correction '+structured+' stores the new supplied pair',()=>check(helpers+String.raw`
do $test$ declare f record;fresh uuid;n jsonb;begin
 select * into f from pg_temp.record_fixture();
 n:='{"calories":50,"micronutrients":[],"source_ref":"2","record_description":"Correct matched food","record_data_type":"Foundation"}';
 fresh:=public.correct_barcode_item(f.post_id,f.owner_id,'00016000275683','Corrected food',100,'g',n`+(structured?`, '{"code":"productCorrected","values":{"name":"Corrected food"}}'::jsonb`:'')+String.raw`);
 perform pg_temp.assert_record(f.post_id,'Correct matched food','Foundation');
end $test$;`));
