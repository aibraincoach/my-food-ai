import {remainderRule,servedQuantity} from '../src/lib/pipeline/remainder-rule.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {user} from './db/helpers.mjs';

// Requires the disposable stack with the snapshot migration installed. Every
// fixture and attempted writer call is rolled back; no real meal is touched.
for(const messageType of ['text','jsonb'])test(`snapshot ${messageType} writer refuses fractional storage before mutation and accepts exact integer control`,async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const owner=await user(1);
 const message=messageType==='text'?"'Leftovers: 2 g'::text":"'{\"code\":\"mealSummary\",\"values\":{\"kind\":\"leftovers\",\"leftovers\":[],\"consumed\":[],\"omitted\":4,\"calories\":16}}'::jsonb";
 const sql=`\\set ON_ERROR_STOP on
begin;
set local lock_timeout='1s';set local statement_timeout='10s';
select gen_random_uuid() as post,gen_random_uuid() as job \\gset
insert into public.posts(id,user_id,status,analysis_initialized_at) values(:'post','${owner.user.id}','processing',now());
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten) values(:'post','${owner.user.id}/'||:'post'||'/0.jpg',0,100,100,false);
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten) values(:'post','${owner.user.id}/'||:'post'||'/1.jpg',1,100,100,true) returning id as photo \\gset
insert into public.post_items(post_id,name,portion_grams,source) values(:'post','Toast',10,'model') returning id as item \\gset
insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients) values(:'item',20,1,2,.5,'[]');
insert into public.jobs(id,post_id,kind,status,payload) values(:'job',:'post','remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',:'photo'));
update public.posts set active_job_id=:'job' where id=:'post';
select set_config('fixture.post',:'post',true),set_config('fixture.job',:'job',true),set_config('fixture.photo',:'photo',true),set_config('fixture.item',:'item',true);
do $proof$
declare p uuid:=current_setting('fixture.post')::uuid;j uuid:=current_setting('fixture.job')::uuid;photo uuid:=current_setting('fixture.photo')::uuid;item uuid:=current_setting('fixture.item')::uuid;rows jsonb;
begin
 rows:=jsonb_build_array(jsonb_build_object('old_id',item,'leftovers_snapshot',true,'portion_grams',8.6,'not_eaten_grams',1.4,'nutrition',jsonb_build_object('calories',17.2,'protein_g',.86,'carbs_g',1.72,'fat_g',.43,'micronutrients','[]'::jsonb)));
 begin
  perform public.apply_post_remainder(p,j,photo,array[item],rows,${message});
  raise exception 'Fractional storage was accepted';
 exception when invalid_parameter_value then null;
 end;
 if not exists(select 1 from public.current_post_items where id=item and portion_grams=10 and not_eaten_grams is null) or (select count(*) from public.post_items where post_id=p)<>1 or exists(select 1 from public.post_comments where post_id=p) or (select payload ? 'remainder_applied' from public.jobs where id=j) then raise exception 'Rejected payload changed meal or receipt';end if;
 rows:=jsonb_build_array(jsonb_build_object('old_id',item,'leftovers_snapshot',true,'portion_grams',8,'not_eaten_grams',2,'nutrition',jsonb_build_object('calories',16,'protein_g',.8,'carbs_g',1.6,'fat_g',.4,'micronutrients','[]'::jsonb)));
 perform public.apply_post_remainder(p,j,photo,array[item],rows,${message});
 if not exists(select 1 from public.current_post_items where post_id=p and portion_grams=8 and not_eaten_grams=2 and portion_grams+not_eaten_grams=10) then raise exception 'Exact control lost stored mass';end if;
end $proof$;
rollback;
`;
 const result=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL],{input:sql,encoding:'utf8',timeout:30000});
 assert.equal(result.status,0,result.stderr);
});

// AUTHORED UNRUN: retain exact numeric conservation for fractional servings.
for(const messageType of ['text','jsonb'])for(const [served,left,consumed]of[[10.3,10,.3],[1.0000000000000002,1,2e-16],[1.14,1,.14],[2.28,2,.28]])test(`snapshot ${messageType} writer conserves unconstrained decimal ${served} minus ${left}`,{timeout:15000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const reconstructed=servedQuantity(consumed,left);assert.equal(reconstructed,served);
 const owner=await user(1),rule=remainderRule(reconstructed,{index:0,remaining_grams:left,total_count:null,remaining_count:null,unit:null});
 assert.equal(rule.consumedGrams,consumed);assert.notEqual(served-left,consumed,'raw binary subtraction is the rejected control');
 const message=messageType==='text'?"'Leftovers snapshot'::text":"'"+JSON.stringify({code:'mealSummary',values:{kind:'leftovers',leftovers:[],consumed:[],omitted:1,calories:rule.consumedGrams*2}})+"'::jsonb";
 const sql=`\\set ON_ERROR_STOP on
begin;set local lock_timeout='1s';set local statement_timeout='5s';
select gen_random_uuid() as post,gen_random_uuid() as job \\gset
insert into public.posts(id,user_id,status,analysis_initialized_at)values(:'post','${owner.user.id}','processing',now());
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten)values(:'post','${owner.user.id}/'||:'post'||'/base.jpg',0,100,100,false);
insert into public.post_media(post_id,storage_path,position,width,height,not_eaten)values(:'post','${owner.user.id}/'||:'post'||'/remaining.jpg',1,100,100,true)returning id as photo \\gset
insert into public.post_items(post_id,name,portion_grams,source)values(:'post','Toast',${served},'model')returning id as item \\gset
insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients)values(:'item',${served*2},${served/10},${served/5},${served/20},'[]');
insert into public.jobs(id,post_id,kind,status,payload)values(:'job',:'post','remainder','running',jsonb_build_object('post_ownership',true,'remainder_photo_id',:'photo'));
update public.posts set active_job_id=:'job'where id=:'post';
select set_config('decimal.post',:'post',true),set_config('decimal.job',:'job',true),set_config('decimal.photo',:'photo',true),set_config('decimal.item',:'item',true);
do $decimal_proof$
declare p uuid:=current_setting('decimal.post')::uuid;j uuid:=current_setting('decimal.job')::uuid;photo uuid:=current_setting('decimal.photo')::uuid;item uuid:=current_setting('decimal.item')::uuid;rows jsonb;
begin
 if(select atttypmod from pg_attribute where attrelid='public.post_items'::regclass and attname='portion_grams')is distinct from -1 then raise exception 'portion_grams has an unexpected fixed scale';end if;
 rows:=jsonb_build_array(jsonb_build_object('old_id',item,'leftovers_snapshot',true,'portion_grams',${served-left},'not_eaten_grams',${left},'nutrition',jsonb_build_object('calories',${rule.consumedGrams*2},'protein_g',${rule.consumedGrams/10},'carbs_g',${rule.consumedGrams/5},'fat_g',${rule.consumedGrams/20},'micronutrients','[]'::jsonb)));
 begin perform public.apply_post_remainder(p,j,photo,array[item],rows,${message});raise exception 'Binary drift was accepted';exception when invalid_parameter_value then null;end;
 if not exists(select 1 from public.current_post_items where id=item and portion_grams=${served} and not_eaten_grams is null)or(select count(*)from public.post_items where post_id=p)<>1 or exists(select 1 from public.post_comments where post_id=p)or(select payload ? 'remainder_applied'from public.jobs where id=j)then raise exception 'Rejected drift mutated snapshot';end if;
 rows:=jsonb_set(rows,'{0,portion_grams}','${JSON.stringify(rule.consumedGrams)}'::jsonb);
 perform public.apply_post_remainder(p,j,photo,array[item],rows,${message});
 if not exists(select 1 from public.current_post_items where post_id=p and portion_grams=${consumed} and not_eaten_grams=${left} and portion_grams+not_eaten_grams=${served})then raise exception 'Exact decimal conservation failed';end if;
end $decimal_proof$;
rollback;`;
 const result=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL],{input:sql,encoding:'utf8',timeout:12000});assert.equal(result.status,0,result.stderr);
});
