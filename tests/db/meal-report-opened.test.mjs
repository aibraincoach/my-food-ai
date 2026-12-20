// #1468: owner Reports list opened state, unopened count and single-report read.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function run(sql){
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+sql+'rollback;',encoding:'utf8',timeout:20000});
 return r;
}
test('reports list carries opened_at/handle/meal fields, opening lowers the count, deleted meal stays marked, non-admin refused',()=>{
 const body=`
 do $t$ declare admin uuid:=gen_random_uuid(); rep uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); outbox uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); n bigint; data jsonb; one jsonb; begin
  insert into auth.users(id) values(admin),(rep);
  insert into public.profiles(id,handle,role) values(admin,'rep_admin_'||substr(admin::text,1,8),'admin'),(rep,'reporter_'||substr(rep::text,1,8),'user');
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(p,rep,'Miso ramen',now()-interval '1 hour','ready','everyone');
  insert into public.meal_report_outbox(id,post_id,state) values(outbox,p,'not_configured');
  insert into public.meal_reports(id,request_id,post_id,user_id,outbox_id,kind,reason,note,model_comment_id,fingerprint,snapshot,created_at) values
   (r1,gen_random_uuid(),p,rep,outbox,'numbers','high','Too much salt',gen_random_uuid(),repeat('a',32),'{"total":{"calories":496}}',now()-interval '2 minutes'),
   (r2,gen_random_uuid(),p,rep,outbox,'numbers','other','Wrong food',gen_random_uuid(),repeat('b',32),'{"total":{"calories":496}}',now()-interval '1 minute');
  n:=public.admin_unopened_meal_report_count(admin);
  if n<>2 then raise exception 'unopened count wrong: %',n; end if;
  data:=public.admin_read_reports(admin,null);
  if jsonb_array_length(data)<>2 then raise exception 'report list wrong: %',data; end if;
  if data->0->>'note'<>'Wrong food' then raise exception 'newest first broken'; end if;
  if (data->0->>'handle') is null or (data->0->>'meal_caption')<>'Miso ramen' or (data->0->>'meal_deleted')::boolean then raise exception 'list fields wrong: %',data->0; end if;
  if (data->0->'opened_at')<>'null'::jsonb then raise exception 'opened_at should start null'; end if;
  if public.admin_mark_meal_report_opened(admin,r2) is not true then raise exception 'mark opened failed'; end if;
  if public.admin_unopened_meal_report_count(admin)<>1 then raise exception 'count did not drop'; end if;
  if public.admin_mark_meal_report_opened(admin,r2) is not true then raise exception 'repeat open failed'; end if;
  data:=public.admin_read_reports(admin,null);
  if (data->0->>'opened_at') is null then raise exception 'opened_at not stored'; end if;
  one:=public.admin_read_report(admin,r2);
  if one->>'note'<>'Wrong food' or (one->'snapshot'->'total'->>'calories')<>'496' then raise exception 'single report wrong: %',one; end if;
  update public.posts set deleted_at=now() where id=p;
  data:=public.admin_read_reports(admin,null);
  if (data->0->>'meal_deleted')::boolean is not true then raise exception 'deleted meal not marked: %',data->0; end if;
  begin perform public.admin_unopened_meal_report_count(rep); raise exception 'non-admin counted reports'; exception when insufficient_privilege then null; end;
  begin perform public.admin_mark_meal_report_opened(rep,r1); raise exception 'non-admin marked report'; exception when insufficient_privilege then null; end;
 end $t$;
 select 'REPORT_OPENED_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/REPORT_OPENED_PASS/);
});
