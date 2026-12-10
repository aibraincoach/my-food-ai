import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {user} from './db/helpers.mjs';
test('service snapshots and owner copy RPCs retain exact nutrition, time and access in one transaction',async()=>{
 assert.ok(process.env.SUPABASE_DB_URL,'SUPABASE_DB_URL is required');
 const first=await user(1),second=await user(2);
 assert.match(first.user.id,/^[0-9a-f-]{36}$/);assert.match(second.user.id,/^[0-9a-f-]{36}$/);
 const sql=`\\set ON_ERROR_STOP on
begin;
${readFileSync(new URL('./fixtures/shared-writer/saved-publication.sql',import.meta.url),'utf8')}
select '${first.user.id}'::uuid as owner_id \\gset
select '${second.user.id}'::uuid as other_id \\gset
select gen_random_uuid() as post_id \\gset
insert into public.posts(id,user_id,caption,status,analysis_initialized_at) values(:'post_id',:'owner_id','Coffee','ready',now());
insert into public.post_items(post_id,name,portion_text,portion_grams,source) values(:'post_id','Coffee','240 ml',null,'user') returning id as item_id \\gset
insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients) values(:'item_id',5.125,1.25,2.5,0.75,'[]');
-- 0093 permits only server writes. Actual save routes are covered by the
-- stock HTTP fixture; seed this rolled-back copy fixture through service access.
set local role service_role;
insert into public.saved_meals(user_id,name,source_post_id,items,drinks)
select :'owner_id','Coffee',:'post_id',jsonb_agg(jsonb_build_object('name',i.name,'portion_text',i.portion_text,'portion_grams',i.portion_grams,'nutrition',to_jsonb(n)-'post_item_id') order by i.id),'[]'::jsonb
from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=:'post_id'
returning id as saved_id \\gset
select set_config('run5.owner',:'owner_id',true),set_config('run5.post',:'post_id',true);
do $$ begin
 begin insert into public.saved_meals(user_id,name,items) values(current_setting('run5.owner')::uuid,repeat('x',81),'[]');raise exception 'Accepted long name';exception when check_violation then null;end;
end $$;
set local role authenticated;
select set_config('request.jwt.claims',json_build_object('sub',:'owner_id','role','authenticated')::text,true);
do $$ begin
 begin perform public.save_meal_from_post(current_setting('run5.post')::uuid,'Coffee');raise exception 'Legacy owner snapshot write allowed';exception when insufficient_privilege then null;end;
end $$;
select pg_temp.publish_saved_fixture(:'saved_id',now()-interval '1 day') as copied_id \\gset
select set_config('run5.copy',:'copied_id',true);
select public.log_post_again(:'post_id',now()-interval '2 hours') as again_id \\gset
select set_config('run5.again',:'again_id',true);
do $$ begin
 if (select sum(n.calories) from public.item_nutrition n join public.current_post_items i on i.id=n.post_item_id where i.post_id=current_setting('run5.copy')::uuid) is distinct from 5.125::numeric then raise exception 'Nutrition changed'; end if;
 if (select sum(n.calories) from public.item_nutrition n join public.current_post_items i on i.id=n.post_item_id where i.post_id=current_setting('run5.again')::uuid) is distinct from 5.125::numeric then raise exception 'Log again nutrition changed';end if;
 if (select status from public.posts where id=current_setting('run5.copy')::uuid)<>'ready' then raise exception 'Copy not ready'; end if;
 if (select eaten_at>now()-interval '23 hours' from public.posts where id=current_setting('run5.copy')::uuid) then raise exception 'Chosen time changed'; end if;
 if (select eaten_at from public.posts where id=current_setting('run5.copy')::uuid) is distinct from now()-interval '1 day' then raise exception 'Exact chosen copy time changed';end if;
 if (select eaten_at from public.posts where id=current_setting('run5.again')::uuid) is distinct from now()-interval '2 hours' then raise exception 'Exact log-again time changed';end if;
end $$;
select set_config('run5.saved',:'saved_id',true),set_config('run5.post',:'post_id',true);
select set_config('request.jwt.claims',json_build_object('sub',:'other_id','role','authenticated')::text,true);
do $$ begin
 if exists(select 1 from public.saved_meals where id=current_setting('run5.saved')::uuid) then raise exception 'Cross-user saved meal visible';end if;
 begin perform pg_temp.publish_saved_fixture(current_setting('run5.saved')::uuid,now());raise exception 'Cross-user log allowed';exception when insufficient_privilege then null;end;
 begin perform public.log_post_again(current_setting('run5.post')::uuid,now());raise exception 'Cross-user copy allowed';exception when insufficient_privilege then null;end;
 begin perform pg_temp.publish_saved_fixture(current_setting('run5.saved')::uuid,now());raise exception 'Helper cross-user log allowed';exception when insufficient_privilege then null;end;
 begin perform public.copy_owned_post(current_setting('run5.post')::uuid,now());raise exception 'Helper cross-user copy allowed';exception when insufficient_privilege then null;end;
end $$;
rollback;`;
 const result=spawnSync('psql',['-X','-qAt','--dbname',process.env.SUPABASE_DB_URL],{input:sql,encoding:'utf8',timeout:90000});
 await first.client.auth.signOut({scope:'local'});await second.client.auth.signOut({scope:'local'});
 assert.equal(result.status,0,result.stderr);
});
