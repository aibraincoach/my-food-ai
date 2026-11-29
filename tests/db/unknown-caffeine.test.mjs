import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {spawnSync} from 'node:child_process';
test('item drink sync accepts unknown caffeine and refuses null water, alcohol and sheet amounts',()=>{
 const u=new URL(process.env.SUPABASE_DB_URL);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname),'disposable local database only');
 const migration=fs.readFileSync(new URL('../../supabase/migrations/0088_unknown_item_caffeine.sql',import.meta.url),'utf8');
 const sql=`begin;set local statement_timeout='5s';set local lock_timeout='1s';
 ${migration}
 do $$ declare owner uuid:=gen_random_uuid();post uuid;item uuid;begin
 insert into auth.users(id)values(owner);insert into profiles(id,handle)values(owner,'unknown-caffeine-fixture');
 insert into posts(user_id,status,caption)values(owner,'ready','unknown caffeine fixture')returning id into post;
 insert into post_items(post_id,name,portion_grams,portion_text)values(post,'Coffee',240,'240 ml')returning id into item;
 insert into item_nutrition(post_item_id,food_category,micronutrients)values(item,'coffee','[]');
 perform public.sync_item_drinks(post,jsonb_build_array(jsonb_build_object('post_item_id',item,'kind','caffeine','amount',null,'ml',240,'label','Coffee')));
 if not exists(select 1 from intake_logs where post_id=post and post_item_id=item and source='item' and kind='caffeine' and amount is null and ml=240)then raise exception 'Unknown caffeine lost';end if;
 -- Each rejected insert is rolled back by its subtransaction; SQL NULL must not pass a CHECK accidentally.
 begin insert into intake_logs(user_id,kind,amount,ml)values(owner,'water',null,240);raise exception 'Null water accepted';exception when check_violation or not_null_violation then null;end;
 begin insert into intake_logs(user_id,kind,amount,ml)values(owner,'caffeine',null,240);raise exception 'Null sheet caffeine accepted';exception when check_violation or not_null_violation then null;end;
 begin update intake_logs set kind='water' where post_id=post;raise exception 'Null item water accepted';exception when check_violation or not_null_violation then null;end;
 begin update intake_logs set kind='alcohol' where post_id=post;raise exception 'Null item alcohol accepted';exception when check_violation or not_null_violation then null;end;
 end $$;rollback;`;
 const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH,PGHOST:u.hostname,PGPORT:u.port,PGDATABASE:u.pathname.slice(1),PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:'disable',PGOPTIONS:'-c statement_timeout=5000 -c lock_timeout=1000'}});
 assert.equal(r.status,0,r.stderr);
});
