import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';

test('author language is atomic, immutable and service managed across creation and retries',()=>{
 const url=process.env.TEST_SQL_DATABASE_URL;
 assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'Owned disposable SQL database required');
 const sql=`begin;set local statement_timeout='5s';
 do $test$ declare owner_id uuid:=gen_random_uuid();operation uuid:=gen_random_uuid();post_id uuid;again uuid;copied uuid;other_id uuid:=gen_random_uuid();draft uuid:=gen_random_uuid();args jsonb;result jsonb;
 begin
 insert into auth.users(id)values(owner_id),(other_id);insert into public.profiles(id,handle)values(owner_id,'locale_'||owner_id),(other_id,'locale_'||other_id);
 args:=jsonb_build_object('p_operation_id',operation,'p_user_id',owner_id,'p_request_key',repeat('a',64),'p_eaten_at',now(),'p_name','Manual food','p_grams',100,'p_nutrition',jsonb_build_object('calories',100,'micronutrients','[]'::jsonb,'source_ref','user:manual'),'p_render_zone','UTC');
 execute 'set local role service_role';
 post_id:=(public.publish_authored_post('food',args,'ja')#>>'{}')::uuid;
 if (select author_locale from public.posts where id=post_id) is distinct from 'ja' then raise exception 'Atomic locale missing';end if;
 again:=(public.publish_authored_post('food',args,'en')#>>'{}')::uuid;
 if again<>post_id or (select author_locale from public.posts where id=post_id) is distinct from 'ja' then raise exception 'Receipt retry rewrote author';end if;
 begin update public.posts set author_locale='en' where id=post_id;raise exception 'Locale update allowed';exception when invalid_parameter_value then if sqlerrm<>'Author locale is immutable' then raise;end if;end;
 begin insert into public.posts(user_id,caption,status,author_locale)values(owner_id,'forged','queued','ja');raise exception 'Caller locale allowed';exception when insufficient_privilege then if sqlerrm<>'Author locale is server managed' then raise;end if;end;
 if nullif(current_setting('mfa.author_locale',true),'') is not null then raise exception 'Creation context leaked';end if;
 copied:=(public.publish_authored_post('copy',jsonb_build_object('p_operation_id',gen_random_uuid(),'p_user_id',owner_id,'p_source_id',post_id,'p_saved',false,'p_eaten_at',now(),'p_render_zone','UTC'),'en')#>>'{}')::uuid;
 if (select author_locale from public.posts where id=copied) is distinct from 'en' then raise exception 'Copy inherited source author';end if;
 if (select n.calories from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id where i.post_id=copied) is distinct from 100::numeric then raise exception 'Copy changed trusted nutrition';end if;
 begin perform public.publish_authored_post('copy',jsonb_build_object('p_operation_id',gen_random_uuid(),'p_user_id',other_id,'p_source_id',post_id,'p_saved',false,'p_eaten_at',now(),'p_render_zone','UTC'),'ja');raise exception 'Copy bypassed source ownership';exception when insufficient_privilege then null;end;
 if nullif(current_setting('request.jwt.claim.sub',true),'') is not null then raise exception 'Copy subject leaked';end if;
 args:=jsonb_build_object('p_operation_id',draft,'p_user_id',owner_id,'p_caption','Caption only','p_eaten_at',now(),'p_shots','[]'::jsonb,'p_not_eaten_positions','[]'::jsonb,'p_save_as_meal',false,'p_render_zone','UTC');
 result:=public.publish_authored_post('upload_reserve',args,'ja');
 result:=public.publish_authored_post('upload_reserve',args,'en');
 result:=public.publish_authored_post('upload_publish',jsonb_build_object('p_operation_id',draft,'p_user_id',owner_id),'en');
 if (select author_locale from public.posts where id=draft) is distinct from 'ja' then raise exception 'Upload lost original author context';end if;
 execute 'set local role authenticated';
 begin perform public.publish_authored_post('food',args,'ja');raise exception 'Authenticated locale RPC allowed';exception when insufficient_privilege then null;end;
 execute 'reset role';
 end $test$;rollback;`;
 const result=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:15000});
 assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
});
