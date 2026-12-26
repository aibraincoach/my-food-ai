import test from 'node:test';import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';import {randomUUID} from 'node:crypto';
const database=process.env.TEST_SQL_DATABASE_URL;
const local=process.env.MFA_TEST_DISPOSABLE==='1'&&database&&['127.0.0.1','localhost'].includes(new URL(database).hostname);
test('others see a meal without its held photo; admins who are not the owner see neither',{skip:!local},()=>{
 const poster=randomUUID(),viewer=randomUUID(),owner=randomUUID(),admin=randomUUID(),post=randomUUID(),media=randomUUID(),comment=randomUUID(),outbox=randomUUID(),report=randomUUID(),trace=randomUUID(),nonce=randomUUID();
 const sql=`begin;set local statement_timeout='10s';set local lock_timeout='1s';
 insert into auth.users(id)values('${poster}'),('${viewer}'),('${owner}'),('${admin}');
 insert into public.profiles(id,handle,role)values('${poster}','screen_${poster.slice(0,8)}','user'),('${viewer}','screen_${viewer.slice(0,8)}','user'),('${owner}','screen_${owner.slice(0,8)}','owner'),('${admin}','screen_${admin.slice(0,8)}','admin');
 insert into public.posts(id,user_id,status,visibility)values('${post}','${poster}','ready','everyone');
 insert into public.post_media(id,post_id,storage_path,kind,position)values('${media}','${post}','${poster}/${post}/0.jpg','photo',0);
 insert into public.post_comments(id,post_id,author,body)values('${comment}','${post}','user','screened fixture');
 insert into public.meal_report_outbox(id,post_id)values('${outbox}','${post}');
 insert into public.meal_reports(id,request_id,post_id,user_id,outbox_id,kind,reason,note,model_comment_id,fingerprint,snapshot)values('${report}',gen_random_uuid(),'${post}','${poster}','${outbox}','down','other','PRIVATE_HELD_REPORT','${comment}','screened-report','{"items":[]}');
 insert into public.model_calls(id,post_id,kind,started_at,duration_ms,request_text)values('${trace}','${post}','spark_identify',now(),1,'PRIVATE_HELD_TRACE');
 insert into public.follows(follower_id,followee_id,status)values('${viewer}','${poster}','accepted');
 insert into public.meal_share_links(post_id,secret_sha256,encrypted_secret,cipher_key_version)values('${post}',repeat('d',64),repeat('a',16)||'.'||repeat('b',51),'v1');
 do $proof$ declare screen_verdict text;expected integer;payload jsonb;begin
 foreach screen_verdict in array array['pending','unknown','sexual','nudity','minor_sexual_or_abusive','violence','none']loop
  update public.post_photo_screens set verdict=screen_verdict,released=false,source_sha256=case when screen_verdict='pending'then null else repeat('a',64)end where media_id='${media}';
  expected:=case when screen_verdict='none'then 1 else 0 end;
  perform set_config('request.jwt.claims','{"sub":"${viewer}","role":"authenticated"}',true);
  -- #2019: the meal itself shows at once. Only the photo waits for its check, or stays away.
  if not public.can_view_post('${post}')then raise exception 'Social permission ignored %',screen_verdict;end if;
  select c into payload from public.read_social_cards(p_post_id=>'${post}')c;
  if payload is null or jsonb_array_length(payload->'photos')<>expected or(expected=0 and position('${media}'in payload::text)>0)then raise exception 'Social card ignored %',screen_verdict;end if;
  select c into payload from public.read_public_meals(array['${post}'::uuid])c;
  if payload is null or jsonb_array_length(payload->'photos')<>expected or(expected=0 and position('${media}'in payload::text)>0)then raise exception 'Public card ignored %',screen_verdict;end if;
  if(select count(*)from public.public_meal_ids()where id='${post}')<>expected then raise exception 'Public page ignored %',screen_verdict;end if;
  if(public.resolve_public_meal_share((select share_code from public.posts where id='${post}'))is not null)is distinct from true then raise exception 'Public share ignored %',screen_verdict;end if;
  if(public.read_meal_share_link(repeat('d',64))is not null)is distinct from true then raise exception 'Capability ignored %',screen_verdict;end if;
  if public.photo_open('${media}',null)is distinct from(expected=1)or public.photo_open('${media}','${viewer}')is distinct from(expected=1)then raise exception 'Photo itself ignored %',screen_verdict;end if;
  payload:=public.read_photo_screen('${post}','${media}',null);
  if(payload is not null)is distinct from(expected=1) then raise exception 'Photo byte gate ignored %',screen_verdict;end if;
  if expected=1 and(payload->>'mode' is distinct from 'screened' or payload->>'sha256' is distinct from repeat('a',64))then raise exception 'Photo byte identity missing';end if;
  payload:=public.read_photo_screen('${post}','${media}','${owner}');
  if payload->>'mode'is distinct from 'inspect'then raise exception 'Owner inspection mode missing';end if;
  payload:=public.admin_read_reports('${admin}','${post}');
  if jsonb_array_length(payload)<>expected then raise exception 'Admin report exposed %',screen_verdict;end if;
  payload:=public.admin_report_groups('${admin}','${post}');
  if(jsonb_array_length(payload)>0)is distinct from(expected=1)then raise exception 'Admin report group exposed %',screen_verdict;end if;
  payload:=public.admin_read_reports('${owner}','${post}');if jsonb_array_length(payload)<>1 then raise exception 'Owner report missing';end if;
  if expected=0 then
   begin perform public.admin_read_screened_trace('${admin}','${post}',null,null,'${nonce}');raise exception 'Admin saw held trace';exception when insufficient_privilege then null;end;
  else
   payload:=public.admin_read_screened_trace('${admin}','${post}',null,null,'${nonce}');if jsonb_array_length(payload)<>1 then raise exception 'Safe trace missing';end if;
  end if;
  payload:=public.admin_read_screened_trace('${owner}','${post}',null,null,'${trace}');if payload#>>'{0,request_text}'is distinct from 'PRIVATE_HELD_TRACE'then raise exception 'Owner trace missing';end if;
  payload:=public.admin_read_content('${admin}','person' ,'${poster}');
  if jsonb_array_length(payload->'posts')<>expected then raise exception 'Admin person projection ignored %',screen_verdict;end if;
  if expected=0 then
   begin perform public.admin_read_content('${admin}','meal',null,'${post}');raise exception 'Admin saw held meal';exception when insufficient_privilege then null;end;
   begin perform public.admin_read_content('${admin}','comments',null,'${post}');raise exception 'Admin saw held thread';exception when insufficient_privilege then null;end;
   begin perform public.admin_read_photo('${admin}','${post}','${media}');raise exception 'Admin saw held photo';exception when insufficient_privilege then null;end;
  end if;
  payload:=public.admin_read_content('${owner}','meal',null,'${post}');
  if(payload#>>'{posts,0,screening,held}')::boolean is distinct from(expected=0)then raise exception 'Owner hold data missing';end if;
  if payload#>>'{posts,0,id}'is distinct from '${post}'then raise exception 'Actual owner lost inspection';end if;
  payload:=public.admin_read_photo('${owner}','${post}','${media}');
  if payload->>'storage_path'is null then raise exception 'Actual owner lost photo inspection';end if;
  perform set_config('request.jwt.claims','{"sub":"${poster}","role":"authenticated"}',true);
  if not public.can_view_post('${post}')then raise exception 'Poster lost own meal';end if;
 end loop;
 if has_function_privilege('authenticated','public.read_photo_screen(uuid,uuid,uuid)','execute') or has_function_privilege('anon','public.read_photo_screen(uuid,uuid,uuid)','execute') then raise exception 'Client can forge screen actor';end if;
 execute 'set local role authenticated';
 begin perform public.read_photo_screen('${post}','${media}','${owner}');raise exception 'Client forged owner inspection';exception when insufficient_privilege then null;end;
 execute 'reset role';
 -- A truly historical photo has no screening row; no backfill or hold is invented.
 delete from public.post_photo_screens where media_id='${media}';
 payload:=public.read_photo_screen('${post}','${media}',null);
 if payload->>'mode'is distinct from 'legacy'then raise exception 'Historical byte gate changed';end if;
 if(select count(*)from public.read_public_meals(array['${post}'::uuid]))<>1 then raise exception 'Historical photo changed';end if;
 end $proof$;
 select 'screened-reader-matrix-pass';rollback;`;
 const output=execFileSync('psql',['-XqAt','--dbname',database,'-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',timeout:20000,maxBuffer:1e6});
 assert.match(output,/screened-reader-matrix-pass/);
});
