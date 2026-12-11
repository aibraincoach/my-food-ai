import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {user} from './db/helpers.mjs';

test('transactional leftovers removal preserves rejected state, restores prior/full totals and queues no nutrition rerun',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const owner=await user(1);
 const sql=`\\set ON_ERROR_STOP on
begin;
set local lock_timeout='1s';set local statement_timeout='10s';
select gen_random_uuid() as post,gen_random_uuid() as j1,gen_random_uuid() as j2,gen_random_uuid() as badjob \\gset
insert into public.posts(id,user_id,status,analysis_initialized_at) values(:'post','${owner.user.id}','processing',now());
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten) values(:'post','${owner.user.id}/'||:'post'||'/0.jpg',0,100,100,false);
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten) values(:'post','${owner.user.id}/'||:'post'||'/1.jpg',1,100,100,true) returning id as firstphoto \\gset
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten) values(:'post','${owner.user.id}/'||:'post'||'/2.jpg',2,100,100,true) returning id as lastphoto \\gset
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten) values(:'post','${owner.user.id}/'||:'post'||'/3.jpg',3,100,100,true) returning id as badphoto \\gset
insert into public.post_items(post_id,name,portion_grams,source) values(:'post','Toast',100,'model') returning id as original \\gset
insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients) values(:'original',200,10,20,5,'[]');
insert into public.jobs(id,post_id,kind,status,payload) values(:'j1',:'post','remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',:'firstphoto'));
update public.posts set active_job_id=:'j1' where id=:'post';
select jsonb_build_array(jsonb_build_object('old_id',:'original','name','Toast','leftovers_snapshot',true,'portion_grams',60,'not_eaten_grams',40,'not_eaten_calories',80,'nutrition',jsonb_build_object('calories',120,'protein_g',6,'carbs_g',12,'fat_g',3,'micronutrients','[]'::jsonb))) as firstrows \\gset
select public.apply_post_remainder(:'post',:'j1',:'firstphoto',array[:'original'::uuid],:'firstrows'::jsonb,'First accepted'::text);
update public.jobs set status='finished' where id=:'j1';
select id as middle from public.current_post_items where post_id=:'post' \\gset
insert into public.jobs(id,post_id,kind,status,payload) values(:'j2',:'post','remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',:'lastphoto'));
update public.posts set active_job_id=:'j2' where id=:'post';
select jsonb_build_array(jsonb_build_object('old_id',:'middle','name','Toast','leftovers_snapshot',true,'portion_grams',30,'not_eaten_grams',70,'not_eaten_calories',140,'nutrition',jsonb_build_object('calories',60,'protein_g',3,'carbs_g',6,'fat_g',1.5,'micronutrients','[]'::jsonb))) as lastrows \\gset
select public.apply_post_remainder(:'post',:'j2',:'lastphoto',array[:'middle'::uuid],:'lastrows'::jsonb,'Latest accepted'::text);
update public.jobs set status='finished' where id=:'j2';
insert into public.jobs(id,post_id,kind,status,payload,error) values(:'badjob',:'post','remainder','error',jsonb_build_object('post_ownership',true,'remainder_photo_id',:'badphoto'),'leftovers_photo_mismatch');
update public.posts set status='failed',fail_reason='leftovers_photo_mismatch',active_job_id=:'badjob' where id=:'post';
select set_config('removal.post',:'post',true),set_config('removal.owner','${owner.user.id}',true),set_config('removal.first',:'firstphoto',true),set_config('removal.last',:'lastphoto',true),set_config('removal.bad',:'badphoto',true),set_config('removal.j1',:'j1',true),set_config('removal.j2',:'j2',true),set_config('removal.badjob',:'badjob',true);
do $proof$
declare p uuid:=current_setting('removal.post')::uuid;owner uuid:=current_setting('removal.owner')::uuid;firstphoto uuid:=current_setting('removal.first')::uuid;lastphoto uuid:=current_setting('removal.last')::uuid;badphoto uuid:=current_setting('removal.bad')::uuid;s jsonb;before_items jsonb;rows jsonb;current_id uuid;message jsonb:='{"code":"mealSummary","values":{"kind":"removal","removal":{"kind":"removedLeftovers"},"totals":{"calories":120,"protein_g":6,"carbs_g":12,"fat_g":3},"approximations":[],"unavailable":[]}}';
begin
 if has_function_privilege('authenticated','public.remove_leftovers_snapshot(uuid,uuid,uuid,text,uuid,jsonb,jsonb)','execute') or has_function_privilege('anon','public.leftovers_removal_snapshot(uuid,uuid)','execute') then raise exception 'Private removal function exposed';end if;
 if public.leftovers_removal_snapshot(p,gen_random_uuid()) is not null then raise exception 'Other owner read private state';end if;
 if public.remove_leftovers_snapshot(p,gen_random_uuid(),badphoto,'wrong',null,null,null) then raise exception 'Other owner removed photo';end if;
 s:=public.leftovers_removal_snapshot(p,owner);before_items:=s->'items';
 begin perform public.remove_leftovers_snapshot(p,owner,badphoto,'stale',current_setting('removal.j2')::uuid,null,null);raise exception 'Stale version accepted';exception when sqlstate 'PT409' then null;end;
 select id into current_id from public.current_post_items where post_id=p;
 rows:=jsonb_build_array(jsonb_build_object('old_id',current_id,'leftovers_snapshot',true,'portion_grams',60,'not_eaten_grams',40,'not_eaten_calories',80,'nutrition',jsonb_build_object('calories',120,'protein_g',6,'carbs_g',12,'fat_g',3,'micronutrients','[]'::jsonb)));
 begin
  -- An ordinary recompute job must not gain access to the snapshot writer.
  with inserted as (insert into public.jobs(post_id,kind,status,payload) values(p,'recompute','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',lastphoto)) returning id)
   update public.posts set active_job_id=(select id from inserted) where id=p;
  perform public.apply_post_remainder(p,(select active_job_id from public.posts where id=p),lastphoto,array[current_id],rows,message);
  raise exception 'Ordinary recompute reached snapshot writer';
 exception when insufficient_privilege then null;
 end;
 begin
  perform public.remove_leftovers_snapshot(p,owner,lastphoto,s->>'version',current_setting('removal.j1')::uuid,rows,'{}'::jsonb);
  raise exception 'Invalid summary was accepted after item writes';
 exception when invalid_parameter_value then
  if sqlerrm<>'A structured meal summary is required' then raise;end if;
 end;
 if (public.leftovers_removal_snapshot(p,owner))->>'version' is distinct from s->>'version' then raise exception 'Post-write summary failure did not roll back state';end if;
 begin
  perform public.remove_leftovers_snapshot(p,owner,lastphoto,s->>'version',current_setting('removal.j1')::uuid,rows,message);
  if not exists(select 1 from public.posts where id=p and status='failed' and fail_reason='leftovers_photo_mismatch' and active_job_id=current_setting('removal.badjob')::uuid) then raise exception 'Unrelated bad-photo failure was dismissed';end if;
  if not exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p and i.portion_grams=60 and n.calories=120) then raise exception 'Retained restoration failed with another bad photo';end if;
  raise exception using errcode='P7701',message='Rollback successful unrelated-failure control';
 exception when sqlstate 'P7701' then null;
 end;
 if (public.leftovers_removal_snapshot(p,owner))->>'version' is distinct from s->>'version' then raise exception 'Successful nested control did not roll back';end if;
 if not public.remove_leftovers_snapshot(p,owner,badphoto,s->>'version',current_setting('removal.j2')::uuid,null,null) then raise exception 'Bad photo removal refused';end if;
 s:=public.leftovers_removal_snapshot(p,owner);
 if s->'items' is distinct from before_items then raise exception 'Never-applied photo changed item or nutrition bytes';end if;
 if exists(select 1 from public.post_media where id=badphoto) or not exists(select 1 from public.posts where id=p and status='ready' and fail_reason is null) then raise exception 'Bad photo failure not cleared';end if;
 select id into current_id from public.current_post_items where post_id=p;
 rows:=jsonb_build_array(jsonb_build_object('old_id',current_id,'leftovers_snapshot',true,'portion_grams',60,'not_eaten_grams',40,'not_eaten_calories',80,'nutrition',jsonb_build_object('calories',120,'protein_g',6,'carbs_g',12,'fat_g',3,'micronutrients','[]'::jsonb)));
 if not public.remove_leftovers_snapshot(p,owner,lastphoto,s->>'version',current_setting('removal.j1')::uuid,rows,message) then raise exception 'Latest removal refused';end if;
 if not exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p and i.portion_grams=60 and i.not_eaten_grams=40 and n.calories=120 and n.protein_g=6) then raise exception 'Prior accepted totals not immediate';end if;
 if exists(select 1 from public.jobs where post_id=p and kind in('recompute','analyze','correct') and status in('queued','running')) or exists(select 1 from public.jobs where post_id=p and kind='remainder' and status in('queued','running')) then raise exception 'Async nutrition rerun queued';end if;
 s:=public.leftovers_removal_snapshot(p,owner);select id into current_id from public.current_post_items where post_id=p;
 rows:=jsonb_build_array(jsonb_build_object('old_id',current_id,'leftovers_snapshot',true,'portion_grams',100,'not_eaten_grams',0,'not_eaten_calories',0,'nutrition',jsonb_build_object('calories',200,'protein_g',10,'carbs_g',20,'fat_g',5,'micronutrients','[]'::jsonb)));
 if not public.remove_leftovers_snapshot(p,owner,firstphoto,s->>'version',null,rows,message) then raise exception 'Only accepted photo removal refused';end if;
 if not exists(select 1 from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=p and i.portion_grams=100 and i.not_eaten_grams=0 and n.calories=200) then raise exception 'Full served totals not immediate';end if;
 if (select status from public.posts where id=p)<>'ready' then raise exception 'Transaction left meal processing';end if;
 if (select count(*) from public.jobs where post_id=p and kind='remainder')<>3 then raise exception 'Removal created or replaced an analysis receipt';end if;
 if (select count(*) from public.jobs where post_id=p and kind='recompute' and status='finished' and payload->>'leftovers_removal'='true' and payload->>'remainder_applied'='true')<>2 then raise exception 'Removal maintenance did not finish inside transaction';end if;
end $proof$;
rollback;
`;
 const result=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL],{input:sql,encoding:'utf8',timeout:30000});assert.equal(result.status,0,result.stderr);
});
