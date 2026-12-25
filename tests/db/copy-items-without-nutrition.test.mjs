// Full migrated disposable DB only. Every seeded row is rolled back.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {connection} from './sharing-helpers.mjs';
test('#1946 Log again copies a meal with an item that has no numbers, and leaves that item without them',()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 const input=`begin;set local lock_timeout='1s';set local statement_timeout='5s';
 do $test$ declare u uuid:=gen_random_uuid();p uuid:=gen_random_uuid();rice uuid:=gen_random_uuid();c uuid;
 begin
 insert into auth.users(id) values(u);insert into profiles(id,handle) values(u,'copy-'||u);
 insert into posts(id,user_id,status,render_time_zone) values(p,u,'ready','Asia/Tokyo');
 insert into post_items(id,post_id,name,portion_grams,source) values(rice,p,'Rice',100,'model'),(gen_random_uuid(),p,'Mystery dish',50,'model');
 insert into item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients,source_ref) values(rice,130,2,28,0,'[]','1');
 perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
 c:=copy_owned_post(p,now());
 if (select count(*) from current_post_items where post_id=c)<>2 then raise exception 'an item was lost';end if;
 if not exists(select 1 from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=c and i.name='Rice' and n.calories=130 and n.protein_g=2 and n.source_ref='1') then raise exception 'numbers changed';end if;
 if exists(select 1 from current_post_items i join item_nutrition n on n.post_item_id=i.id where i.post_id=c and i.name='Mystery dish') then raise exception 'blank numbers were written';end if;
 end $test$;rollback;`;
 const r=spawnSync('psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:15000});
 assert.ifError(r.error);assert.equal(r.status,0,r.stderr);
});
