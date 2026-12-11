// AUTHORED UNRUN: actual current-main schema, both composed snapshot overloads,
// synchronous removal and hidden-fact drift. Every row change rolls back.
import test from 'node:test';
import assert from 'node:assert/strict';
import{spawnSync}from'node:child_process';
import{user}from'./helpers.mjs';
for(const structured of [false,true])test(`current0125 facts survive ${structured?'jsonb':'text'} snapshots and synchronous removal`,{timeout:20000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const url=process.env.TEST_SQL_DATABASE_URL;assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const owner=await user(1);
 const message="'{\"code\":\"mealSummary\",\"values\":{\"kind\":\"leftovers\",\"leftovers\":[],\"consumed\":[],\"omitted\":1,\"calories\":120}}'::jsonb";
 const sql=`begin;set local lock_timeout='1s';set local statement_timeout='10s';
 do $proof$
 declare owner uuid:='${owner.user.id}';p uuid:=gen_random_uuid();original uuid;current_id uuid;first_photo uuid;last_photo uuid;next_photo uuid;j uuid;first_job uuid;last_job uuid;rows jsonb;state jsonb;
 begin
  insert into public.posts(id,user_id,status,analysis_initialized_at)values(p,owner,'processing',now());
  insert into public.post_media(post_id,storage_path,kind,not_eaten,position)values(p,owner||'/'||p||'/0.jpg','photo',false,0);
  insert into public.post_media(post_id,storage_path,kind,not_eaten,position)values(p,owner||'/'||p||'/1.jpg','photo',true,1)returning id into first_photo;
  insert into public.post_media(post_id,storage_path,kind,not_eaten,position)values(p,owner||'/'||p||'/2.jpg','photo',true,2)returning id into last_photo;
  insert into public.post_items(post_id,name,portion_grams,source)values(p,'Toast',100,'model')returning id into original;
  insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients,source_ref,record_description,record_data_type,name_ja)values(original,200,10,20,5,'[]','123','Fixture toast','Foundation','トースト');
  rows:=jsonb_build_array(jsonb_build_object('old_id',original,'name','Toast','leftovers_snapshot',true,'portion_grams',60,'not_eaten_grams',40,'not_eaten_calories',80,'nutrition',jsonb_build_object('calories',120,'protein_g',6,'carbs_g',12,'fat_g',3,'micronutrients','[]'::jsonb,'source_ref','123')));
  insert into public.jobs(post_id,kind,status,payload)values(p,'remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',first_photo))returning id into first_job;
  update public.posts set active_job_id=first_job where id=p;
  perform public.apply_post_remainder(p,first_job,first_photo,array[original],rows,${structured?message:"'Fixture leftovers'::text"});
  select i.id into current_id from public.current_post_items i where i.post_id=p;
  if(select n.name_ja from public.item_nutrition n where n.post_item_id=current_id)is distinct from 'トースト'then raise exception 'First snapshot lost hidden fact';end if;
  update public.jobs set status='finished'where id=first_job;
  rows:=jsonb_build_array(jsonb_build_object('old_id',current_id,'name','Toast','leftovers_snapshot',true,'portion_grams',30,'not_eaten_grams',70,'not_eaten_calories',140,'nutrition',jsonb_build_object('calories',60,'protein_g',3,'carbs_g',6,'fat_g',1.5,'micronutrients','[]'::jsonb,'source_ref','123')));
  insert into public.jobs(post_id,kind,status,payload)values(p,'remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',last_photo))returning id into last_job;
  update public.posts set status='processing',active_job_id=last_job where id=p;
  select i.id into current_id from public.current_post_items i where i.post_id=p;
  perform public.apply_post_remainder(p,last_job,last_photo,array[current_id],rows,${structured?message:"'Fixture leftovers'::text"});
  update public.jobs set status='finished'where id=last_job;update public.posts set status='ready'where id=p;
  select i.id into current_id from public.current_post_items i where i.post_id=p;
  state:=public.leftovers_removal_snapshot(p,owner);
  rows:=jsonb_build_array(jsonb_build_object('old_id',current_id,'name','Toast','leftovers_snapshot',true,'portion_grams',60,'not_eaten_grams',40,'not_eaten_calories',80,'nutrition',jsonb_build_object('calories',120,'protein_g',6,'carbs_g',12,'fat_g',3,'micronutrients','[]'::jsonb,'source_ref','123','name_ja','トースト')));
  update public.item_nutrition set name_ja='パン'where post_item_id=current_id;
  begin perform public.remove_leftovers_snapshot(p,owner,last_photo,state->>'version',first_job,rows,${message});raise exception 'Hidden-fact drift bypassed opaque snapshot fence';exception when sqlstate 'PT409'then null;end;
  if not exists(select 1 from public.post_media where id=last_photo)or not exists(select 1 from public.current_post_items where id=current_id and portion_grams=30 and not_eaten_grams=70)then raise exception 'Refused removal mutated meal';end if;
  update public.item_nutrition set name_ja='トースト'where post_item_id=current_id;state:=public.leftovers_removal_snapshot(p,owner);
  if not public.remove_leftovers_snapshot(p,owner,last_photo,state->>'version',first_job,rows,${message})then raise exception 'Owned removal refused';end if;
  select i.id into current_id from public.current_post_items i where i.post_id=p;
  if not exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.id=current_id and i.portion_grams=60 and i.not_eaten_grams=40 and n.calories=120 and n.name_ja='トースト'and n.source_ref='123'and n.record_description='Fixture toast'and n.record_data_type='Foundation')then raise exception 'Removal changed retained numbers/source/name facts';end if;
  -- Do not let the card-only maintenance job race the next owned fixture.
  update public.jobs set status='finished'where post_id=p and status='queued';
  insert into public.post_media(post_id,storage_path,kind,not_eaten,position)values(p,owner||'/'||p||'/3.jpg','photo',true,3)returning id into next_photo;
  insert into public.jobs(post_id,kind,status,payload)values(p,'remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',next_photo))returning id into j;
  update public.posts set status='processing',active_job_id=j where id=p;
  rows:=jsonb_set(rows,'{0,old_id}',to_jsonb(current_id));rows:=jsonb_set(rows,'{0,nutrition,name_ja}','null'::jsonb);
  rows:=jsonb_set(rows,'{0,portion_grams}','0');rows:=jsonb_set(rows,'{0,not_eaten_grams}','100');rows:=jsonb_set(rows,'{0,not_eaten_calories}','200');
  rows:=jsonb_set(rows,'{0,nutrition,calories}','0');rows:=jsonb_set(rows,'{0,nutrition,protein_g}','0');rows:=jsonb_set(rows,'{0,nutrition,carbs_g}','0');rows:=jsonb_set(rows,'{0,nutrition,fat_g}','0');
  perform public.apply_post_remainder(p,j,next_photo,array[current_id],rows,${structured?message:"'Fixture leftovers'::text"});
  if exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p and n.name_ja is not null)then raise exception 'Explicit null did not clear hidden fact';end if;
  update public.jobs set status='finished'where id=j;update public.posts set status='ready'where id=p;
  select i.id into current_id from public.current_post_items i where i.post_id=p;
  if not exists(select 1 from public.current_post_items where id=current_id and portion_grams=0 and not_eaten_grams=100)then raise exception 'Zero-consumed fixture did not persist';end if;
  state:=public.leftovers_removal_snapshot(p,owner);
  rows:=jsonb_set(rows,'{0,old_id}',to_jsonb(current_id));rows:=jsonb_set(rows,'{0,portion_grams}','60');rows:=jsonb_set(rows,'{0,not_eaten_grams}','40');rows:=jsonb_set(rows,'{0,not_eaten_calories}','80');
  rows:=jsonb_set(rows,'{0,nutrition,calories}','120');rows:=jsonb_set(rows,'{0,nutrition,protein_g}','6');rows:=jsonb_set(rows,'{0,nutrition,carbs_g}','12');rows:=jsonb_set(rows,'{0,nutrition,fat_g}','3');
  if not public.remove_leftovers_snapshot(p,owner,next_photo,state->>'version',first_job,rows,${message})then raise exception 'Zero-consumed removal refused';end if;
  if not exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p and i.portion_grams=60 and i.not_eaten_grams=40 and n.calories=120 and n.source_ref='123'and n.name_ja is null)then raise exception 'Zero-consumed removal resurrected hidden fact or changed retained numbers';end if;
  if(select n.name_ja from public.item_nutrition n where n.post_item_id=original)is distinct from 'トースト'then raise exception 'Original hidden source fact changed';end if;
 end $proof$;rollback;`;
 const result=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url],{input:sql,encoding:'utf8',timeout:15000});assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
});
