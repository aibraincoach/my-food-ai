// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/meal-groups.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function run(sql){
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+sql+'rollback;',encoding:'utf8',timeout:20000});
 return r;
}
const fixture=`
create temp table if not exists _meal_group_fixture(owner uuid primary key,other uuid unique);
truncate _meal_group_fixture;
do $f$ declare u uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); begin
 insert into auth.users(id) values(u),(o);
 insert into public.profiles(id,handle) values(u,'grp_'||substr(u::text,1,8)),(o,'grp_'||substr(o::text,1,8));
 insert into _meal_group_fixture values(u,o);
end $f$;
`;
test('group, repeat, join, remove one and split with the 30-minute, 150 m and midnight rules',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); far uuid:=gen_random_uuid(); gap uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); g jsonb; gid uuid; n int; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  select id into o from public.profiles where id<>u order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '18 minutes','ready','everyone'),
   (p3,u,'three',now()-interval '16 minutes','ready','everyone'),
   (p4,u,'four',now()-interval '14 minutes','ready','everyone'),
   (far,u,'far',now()-interval '15 minutes','ready','everyone'),
   (gap,u,'gap',now()-interval '100 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values
   (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671),(p4,35.6812,139.7671),(far,35.69,139.7671),(gap,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  if g->>'ok'<>'true' or (select count(*) from public.meal_group_posts where group_id=gid)<>3 then raise exception 'group failed: %',g; end if;
  if public.group_meals(array[p3,p2,p1],'UTC')->>'group_id'<>gid::text then raise exception 'repeat changed the group'; end if;
  if (select count(*) from public.meal_group_posts where group_id=gid)<>3 then raise exception 'repeat duplicated links'; end if;
  g:=public.join_meal_group(gid,p4,'UTC');
  if (select count(*) from public.meal_group_posts where group_id=gid)<>4 then raise exception 'join failed'; end if;
  if public.join_meal_group(gid,p4,'UTC')->>'joined'<>'0' then raise exception 'repeat join was not idempotent'; end if;
  begin perform public.join_meal_group(gid,far,'UTC'); raise exception 'far photo joined'; exception when invalid_parameter_value then null; end;
  begin perform public.join_meal_group(gid,gap,'UTC'); raise exception 'gap photo joined'; exception when invalid_parameter_value then null; end;
  g:=public.remove_meal_from_group(p2);
  if (select count(*) from public.meal_group_posts where group_id=gid)<>3 then raise exception 'remove one failed'; end if;
  if public.remove_meal_from_group(p2)->>'removed'<>'0' then raise exception 'repeat remove was not idempotent'; end if;
  perform public.remove_meal_from_group(p1);perform public.remove_meal_from_group(p3);
  if exists(select 1 from public.meal_groups where id=gid) then raise exception 'dissolved group remains'; end if;
  g:=public.group_meals(array[p1,p3,p4],'UTC'); gid:=(g->>'group_id')::uuid;
  g:=public.split_meal_group(gid,'UTC');
  if g->>'split'<>'true' or exists(select 1 from public.meal_group_posts where group_id=gid) then raise exception 'split failed'; end if;
  if public.split_meal_group(gid,'UTC')->>'split'<>'false' then raise exception 'repeat split was not idempotent'; end if;
  -- Different audiences cannot group.
  update public.posts set visibility='only_me' where id=p4;
  begin perform public.group_meals(array[p1,p4],'UTC'); raise exception 'mixed audience grouped'; exception when invalid_parameter_value then null; end;
  update public.posts set visibility='everyone' where id=p4;
  -- Two photos group; one does not.
  begin perform public.group_meals(array[p1],'UTC'); raise exception 'one photo grouped'; exception when invalid_parameter_value then null; end;
  -- Another person cannot group or split.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  begin perform public.group_meals(array[p1,p2],'UTC'); raise exception 'other user grouped'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  if public.split_meal_group(gid,'UTC')->>'split'<>'false' then raise exception 'other user split'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  if exists(select 1 from public.meal_groups where id=gid) is not true then raise exception 'other user dissolved'; end if;
 end $t$;
 select 'MEAL_GROUPS_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_PASS/);
});
test('join_meal_group rejects a null or invalid time zone before midnight checks',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); gid uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '18 minutes','ready','everyone'),
   (p3,u,'extra',now()-interval '16 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values
   (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  gid:=(public.group_meals(array[p1,p2],'UTC')->>'group_id')::uuid;
  begin perform public.join_meal_group(gid,p3,null); raise exception 'null zone joined'; exception when invalid_parameter_value then null; end;
  begin perform public.join_meal_group(gid,p3,''); raise exception 'empty zone joined'; exception when invalid_parameter_value then null; end;
  begin perform public.join_meal_group(gid,p3,'Not/A/Zone'); raise exception 'bogus zone joined'; exception when invalid_parameter_value then null; end;
  perform public.join_meal_group(gid,p3,'UTC');
 end $t$;
 select 'MEAL_GROUPS_JOIN_TZ_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_JOIN_TZ_PASS/);
});
test('midnight, missing place and account deletion rules hold',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); g jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (a,u,'late',(date_trunc('day',now() at time zone 'UTC')+interval '23 hours 50 minutes') at time zone 'UTC','ready','everyone'),
   (b,u,'early',(date_trunc('day',now() at time zone 'UTC')+interval '1 day 10 minutes') at time zone 'UTC','ready','everyone'),
   (c,u,'noplace',now()-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(a,35.6812,139.7671),(b,35.6812,139.7671);
  begin perform public.group_meals(array[a,b],'UTC'); raise exception 'crossed midnight'; exception when invalid_parameter_value then null; end;
  begin perform public.group_meals(array[a,c],'UTC'); raise exception 'missing place grouped'; exception when invalid_parameter_value then null; end;
  g:=public.group_meals(array[a,b],'Asia/Tokyo');
  if g->>'ok'<>'true' then raise exception 'valid group refused in other zone'; end if;
  if public.meal_group_distance_metres()<>150 then raise exception 'distance constant changed'; end if;
 end $t$;
 do $d$ declare u uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  if (select count(*) from public.meal_group_posts where user_id=u)<>2 then raise exception 'fixture group missing'; end if;
  delete from auth.users where id=u;
  if exists(select 1 from public.meal_groups where user_id=u) or exists(select 1 from public.meal_group_posts where user_id=u) then raise exception 'account deletion left groups'; end if;
 end $d$;
 select 'MEAL_GROUPS_RULES_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_RULES_PASS/);
});
test('suggestions: ask from the 3rd photo, join later ones, keep separate, past-day question, settings and notification',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); far uuid:=gen_random_uuid(); g jsonb; gid uuid; due jsonb; base timestamptz:='2026-06-15T18:00:00Z'; begin
  select owner,other into u,o from _meal_group_fixture;
  if u is null or o is null or u=o then raise exception 'fixture users missing or identical'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- New account defaults: suggestions on, notifications off.
  if (select group_suggestions_enabled from public.profiles where id=u) is not true then raise exception 'suggestions should start on'; end if;
  if (select group_notify from public.profiles where id=u) is not false then raise exception 'notify should start off'; end if;
  -- One photo: nothing. Two photos: nothing. Third photo: the question.
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(p1,u,'one',base-interval '20 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671);
  if public.suggest_meal_group(p1,'UTC')->>'action'<>'none' then raise exception 'asked at one photo'; end if;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(p2,u,'two',base-interval '18 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p2,35.6812,139.7671);
  if public.suggest_meal_group(p2,'UTC')->>'action'<>'none' then raise exception 'asked at two photos'; end if;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(p3,u,'three',base-interval '16 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p3,35.6812,139.7671);
  g:=public.suggest_meal_group(p3,'UTC');
  if g->>'action'<>'suggest' or g->>'anchor_post_id'<>p1::text or (g->>'count')::int<>3 then raise exception 'third photo did not ask: %',g; end if;
  if exists(select 1 from public.meal_group_questions where user_id=u and anchor_post_id=p1) then raise exception 'authenticated suggest wrote a question row'; end if;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('role','service_role',true);
  g:=public.suggest_meal_group(p3,'UTC');
  if g->>'action'<>'suggest' then raise exception 'worker suggest failed: %',g; end if;
  if not exists(select 1 from public.meal_group_questions where user_id=u and anchor_post_id=p1) then raise exception 'worker did not persist the question'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p4,u,'four',base-interval '14 minutes','ready','everyone'),
   (far,u,'far',base-interval '10 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values
   (p4,35.6812,139.7671),(far,35.69,139.7671);
  -- Notifications are off by default, so nothing is due; switch on and make the sitting due.
  perform set_config('role','postgres',true);
  update public.meal_group_questions set due_at=clock_timestamp()-interval '1 minute',created_at=clock_timestamp()-interval '31 minutes' where user_id=u and anchor_post_id=p1;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  due:=public.due_meal_group_notifications(20);
  if jsonb_array_length(due)<>0 then raise exception 'notified while off: %',due; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform public.set_meal_group_settings(true,true);
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  due:=public.due_meal_group_notifications(20);
  if jsonb_array_length(due)<>1 or (due->0->>'anchor_post_id')<>p1::text then raise exception 'due notification missing: %',due; end if;
  -- One notification per sitting: mark sent, nothing more is due.
  if public.mark_meal_group_notification_sent((due->0->>'id')::uuid) is not true then raise exception 'mark sent failed'; end if;
  if jsonb_array_length(public.due_meal_group_notifications(20))<>0 then raise exception 'notification repeated'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- Make one meal: the question is answered and the later photo joins by itself.
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('role','postgres',true);
  if (select answered_at from public.meal_group_questions where user_id=u and anchor_post_id=p1) is null then raise exception 'grouping did not answer the question'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('role','service_role',true);
  g:=public.suggest_meal_group(p4,'UTC');
  if g->>'action'<>'join' then raise exception 'worker auto-join must return join: %',g; end if;
  if (select count(*) from public.meal_group_posts where group_id=gid)<>4 then raise exception 'worker auto-join failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('role','authenticated',true);
  g:=public.suggest_meal_group(p4,'UTC');
  if g->>'action'<>'join' or (g->>'already_joined')::boolean is distinct from true then raise exception 'authenticated undo hint missing after auto-join: %',g; end if;
  perform public.ack_meal_group_auto_join(p4);
  if public.suggest_meal_group(p4,'UTC')->>'action'<>'none' then raise exception 'authenticated suggest after ack should be none'; end if;
  -- A far photo does not join or ask.
  if public.suggest_meal_group(far,'UTC')->>'action'<>'none' then raise exception 'far photo joined or asked'; end if;
  -- Keep separate: split records a dismissal so the sitting is not offered again.
  perform public.split_meal_group(gid,'UTC');
  perform set_config('role','postgres',true);
  delete from public.meal_group_questions where user_id=u;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  if public.suggest_meal_group(p3,'UTC')->>'action'<>'none' then raise exception 'asked again after Keep separate'; end if;
  if public.day_meal_group_suggestion((base at time zone 'UTC')::date,'UTC')->>'action'<>'none' then raise exception 'day suggest after split'; end if;
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  if jsonb_array_length(public.due_meal_group_notifications(20))<>0 then raise exception 'dismissed sitting notified'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  -- Suggestions off stops new questions and joining; grouped meals stay grouped.
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform public.set_meal_group_settings(false,true);
  perform set_config('role','postgres',true);
  delete from public.meal_group_dismissals where user_id=u;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  if public.suggest_meal_group(p3,'UTC')->>'action'<>'none' then raise exception 'asked while suggestions off'; end if;
  perform public.set_meal_group_settings(true,false);
  -- Past-day question finds the sitting once on an older day.
  g:=public.day_meal_group_suggestion((base at time zone 'UTC')::date,'UTC');
  if g->>'action'<>'suggest' or (g->>'count')::int<>4 then raise exception 'past-day question wrong: %',g; end if;
  if (select group_suggestions_enabled from public.profiles where id=u) is not true then raise exception 'owner suggestions not on: %',(select row(group_suggestions_enabled,group_notify) from public.profiles where id=u); end if;
  -- Another person cannot ask, dismiss or change settings for this owner.
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',o::text,true);
  if public.suggest_meal_group(p3,'UTC')->>'action'<>'none' then raise exception 'other user suggested on owner posts'; end if;
  begin perform public.dismiss_meal_group_suggestion(p1); raise exception 'other user dismissed'; exception when insufficient_privilege then null; end;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',o::text,true);
  perform public.set_meal_group_settings(false,true);
  if (select group_suggestions_enabled from public.profiles where id=o) is not false then raise exception 'other user settings unchanged'; end if;
  perform set_config('role','postgres',true);
  if (select group_suggestions_enabled from public.profiles where id=u) is not true then raise exception 'other user changed owner settings'; end if;
 end $t$;
 select 'MEAL_GROUPS_SUGGEST_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_SUGGEST_PASS/);
});

test('remove_meal_from_group dismissal blocks worker re-join until explicit group_meals',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); gid uuid; g jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  update public.profiles set group_suggestions_enabled=true where id=u;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '18 minutes','ready','everyone'),
   (p3,u,'three',now()-interval '16 minutes','ready','everyone'),
   (p4,u,'four',now()-interval '14 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values
   (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671),(p4,35.6812,139.7671);
  gid:=(public.group_meals(array[p1,p2,p3],'UTC')->>'group_id')::uuid;
  perform public.remove_meal_from_group(p2);
  perform set_config('role','service_role',true);
  if not exists(select 1 from public.meal_group_dismissals d where d.user_id=u and d.anchor_post_id=p2) then raise exception 'remove did not dismiss'; end if;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  if public.suggest_meal_group(p2,'UTC')->>'action'<>'none' then raise exception 'removed photo re-joined via suggest'; end if;
  if public.suggest_meal_group(p4,'UTC')->>'action'<>'join' then raise exception 'new photo should still join remaining group'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform public.split_meal_group(gid,'UTC');
  perform set_config('role','service_role',true);
  if not exists(select 1 from public.meal_group_dismissals d where d.user_id=u) then raise exception 'split did not record a dismissal'; end if;
  delete from public.meal_group_dismissals where user_id=u;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  g:=public.group_meals(array[p1,p2,p3],'UTC');
  if g->>'group_id' is null then raise exception 'explicit regroup failed: %',g; end if;
  perform set_config('role','service_role',true);
  if exists(select 1 from public.meal_group_dismissals d where d.user_id=u) then raise exception 'regroup left dismissal'; end if;
 end $t$;
 select 'MEAL_GROUPS_REMOVE_DISMISS_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_REMOVE_DISMISS_PASS/);
});

test('the map shows a grouped meal once per area with summed calories',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); out jsonb; g jsonb; gid uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '18 minutes','ready','everyone'),
   (p3,u,'three',now()-interval '16 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  insert into public.current_post_items(id,post_id,name) values(gen_random_uuid(),p1,'a'),(gen_random_uuid(),p2,'b'),(gen_random_uuid(),p3,'c');
  insert into public.item_nutrition(post_item_id,calories) select id,100 from public.current_post_items where post_id=any(array[p1,p2,p3]);
  out:=public.map_my_places();
  if (jsonb_array_length(out->'places'))<>1 or (out->'places'->0->>'count')::int<>3 then raise exception 'ungrouped map wrong: %',out; end if;
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  out:=public.map_my_places();
  if (jsonb_array_length(out->'places'))<>1 then raise exception 'area split: %',out; end if;
  if (out->'places'->0->>'count')::int<>1 then raise exception 'group counted more than once: %',out; end if;
  if jsonb_array_length(out->'places'->0->'meals')<>1 or (out->'places'->0->'meals'->0->>'id')<>p1::text then raise exception 'group not shown once: %',out; end if;
  if (out->'places'->0->'meals'->0->>'kcal')::int<>300 then raise exception 'calories not summed: %',out; end if;
 end $t$;
 select 'MEAL_GROUPS_MAP_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_MAP_PASS/);
});
test('owner agent group links are service-only and list every member in order',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); g jsonb; gid uuid; out jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '10 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '8 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  out:=public.owner_meal_group_links(array[p1]);
  if jsonb_array_length(out)<>2 or (out->0->>'post_id')<>p1::text or (out->1->>'post_id')<>p2::text then raise exception 'owner links wrong: %',out; end if;
  if has_function_privilege('authenticated','public.owner_meal_group_links(uuid[])','execute') then raise exception 'owner links exposed'; end if;
 end $t$;
 select 'MEAL_GROUPS_OWNER_LINKS_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_OWNER_LINKS_PASS/);
});
test('join at the member cap stays idempotent for an existing member',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); g jsonb; gid uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('role','postgres',true);
  create or replace function public.meal_group_max_members() returns integer language sql immutable parallel safe set search_path = '' as $$ select 2; $$;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '18 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  if public.join_meal_group(gid,p1,'UTC')->>'joined'<>'0' then raise exception 'repeat join on full group not idempotent'; end if;
  begin perform public.join_meal_group(gid,gen_random_uuid(),'UTC'); raise exception 'third join allowed'; exception when invalid_parameter_value then null; end;
 end $t$;
 select 'JOIN_CAP_IDEMPOTENT_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/JOIN_CAP_IDEMPOTENT_PASS/);
});
test('whole-meal private share link resolves the group and ends after split; per-post link stays single',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); i1 uuid:=gen_random_uuid(); i2 uuid:=gen_random_uuid(); g jsonb; gid uuid; sha text:=repeat('a',64); post_sha text:=repeat('b',64); cipher text:=repeat('A',16)||'.'||repeat('B',51); link jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'first',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'',now()-interval '18 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  insert into public.post_media(id,post_id,storage_path,kind,position) values(m1,p1,u::text||'/'||p1::text||'/0.jpg','photo',0),(m2,p2,u::text||'/'||p2::text||'/0.jpg','photo',0);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('role','postgres',true);
  update public.post_photo_screens set verdict='none',source_sha256=repeat('c',64),decided_at=now() where media_id in (m1,m2);
  perform set_config('role','service_role',true);
  insert into public.post_items(id,post_id,name,portion_grams,portion_text,source) values(i1,p1,'Rice',100,'100 g','user'),(i2,p2,'Tea',200,'200 ml','user');
  if public.replace_meal_group_share_link(gid,u,sha,cipher,'v1',true) is not true then raise exception 'group link create failed'; end if;
  if public.replace_meal_share_link(p1,u,post_sha,cipher,'v1',true) is not true then raise exception 'post link create failed'; end if;
  link:=public.read_meal_share_link(sha);
  if link is null or jsonb_array_length(link->'photos')<>2 then raise exception 'group link photos wrong: %',link; end if;
  if jsonb_array_length(link->'items')<>2 then raise exception 'group link items wrong: %',link; end if;
  if link->>'caption'<>'first' then raise exception 'group caption wrong: %',link->>'caption'; end if;
  if link->>'id'<>p1::text then raise exception 'group link anchor wrong'; end if;
  if link->'photos'->0->>'post_id'<>p1::text or link->'photos'->1->>'post_id'<>p2::text then raise exception 'group photo post ids wrong: %',link->'photos'; end if;
  if public.read_meal_share_link(post_sha)->>'id'<>p1::text or jsonb_array_length(public.read_meal_share_link(post_sha)->'photos')<>1 then raise exception 'per-post link changed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform public.split_meal_group(gid,'UTC');
  perform set_config('role','service_role',true);
  if public.read_meal_share_link(sha) is not null then raise exception 'group link survived split'; end if;
  if public.read_meal_share_link(post_sha) is null then raise exception 'post link ended on split'; end if;
 end $t$;
 select 'GROUP_SHARE_LINK_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/GROUP_SHARE_LINK_PASS/);
});
test('group visibility changes every photo all-or-none; earlier joins keep time order; mixed audiences refused; other user refused',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p0 uuid:=gen_random_uuid(); g jsonb; gid uuid; r jsonb; n int; base timestamptz:='2026-06-15T18:00:00Z'; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  select id into o from public.profiles where id<>u order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p0,u,'earlier',base-interval '25 minutes','ready','everyone'),
   (p1,u,'one',base-interval '20 minutes','ready','everyone'),
   (p2,u,'two',base-interval '10 minutes','ready','everyone'),
   (p3,u,'three',base-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values
   (p0,35.6812,139.7671),(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  -- Changing visibility on one member changes both, all or none.
  r:=public.set_meal_visibility(p2,'only_me');
  if (r->>'updated')::int<>2 then raise exception 'group visibility did not update both: %',r; end if;
  if exists(select 1 from public.posts where id in(p1,p2) and visibility<>'only_me') then raise exception 'member left public'; end if;
  -- Another person sees no group links for the now-private group and cannot change visibility.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',o::text,true);
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))<>0 then raise exception 'private group links exposed to other user'; end if;
  begin perform public.set_meal_visibility(p1,'everyone'); raise exception 'other user changed visibility'; exception when insufficient_privilege then null; end;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))=0 then raise exception 'owner group links missing after private'; end if;
  -- Mixed audiences cannot join the group.
  begin perform public.join_meal_group(gid,p3,'UTC'); raise exception 'mixed audience joined'; exception when invalid_parameter_value then null; end;
  -- Back to everyone, join a later photo, then an earlier photo joins and sits first.
  r:=public.set_meal_visibility(p1,'everyone');
  if exists(select 1 from public.posts where id in(p1,p2) and visibility<>'everyone') then raise exception 'group visibility did not update all'; end if;
  perform public.join_meal_group(gid,p3,'UTC');
  perform public.join_meal_group(gid,p0,'UTC');
  if (select array_agg(post_id order by position) from public.meal_group_posts where group_id=gid) <> array[p0,p1,p2,p3] then
   raise exception 'positions not chronological: %',(select array_agg(post_id order by position) from public.meal_group_posts where group_id=gid);
  end if;
  -- A single post still changes visibility through the same function.
  p0:=gen_random_uuid();
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(p0,u,'solo',now(),'ready','everyone');
  r:=public.set_meal_visibility(p0,'only_me');
  if (r->>'updated')::int<>1 or (select visibility from public.posts where id=p0)<>'only_me' then raise exception 'single visibility failed: %',r; end if;
 end $t$;
 select 'GROUP_VISIBILITY_ORDER_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/GROUP_VISIBILITY_ORDER_PASS/);
});

test('the analyze worker (service role, no auth.uid) still gets the grouping suggestion for the post owner',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); g jsonb; base timestamptz:='2026-06-15T18:00:00Z'; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'a',base-interval '20 minutes','ready','everyone'),
   (p2,u,'b',base-interval '10 minutes','ready','everyone'),
   (p3,u,'c',base-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  g:=public.suggest_meal_group(p3,'UTC');
  if g->>'ok'<>'true' or g->>'action'<>'suggest' or (g->>'count')::int<>3 then raise exception 'service suggest failed: %',g; end if;
  if not exists(select 1 from public.meal_group_questions where user_id=u and anchor_post_id=p1) then raise exception 'service suggest did not record the question'; end if;
 end $t$;
 select 'SERVICE_SUGGEST_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/SERVICE_SUGGEST_PASS/);
});

test('join checks 30 minutes and 150 m against chronological neighbours, not only the latest photo',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); earlier uuid:=gen_random_uuid(); tooearly uuid:=gen_random_uuid(); middle uuid:=gen_random_uuid(); far uuid:=gen_random_uuid(); g jsonb; gid uuid; base timestamptz:='2026-06-15T18:00:00Z'; begin
  select owner into u from _meal_group_fixture;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (a,u,'10:00',base-interval '60 minutes','ready','everyone'),
   (b,u,'10:30',base-interval '30 minutes','ready','everyone'),
   (earlier,u,'09:35',base-interval '85 minutes','ready','everyone'),
   (tooearly,u,'09:25',base-interval '120 minutes','ready','everyone'),
   (middle,u,'10:15',base-interval '45 minutes','ready','everyone'),
   (far,u,'09:50',base-interval '70 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values
   (a,35.6812,139.7671),(b,35.6812,139.7671),(earlier,35.6812,139.7671),(tooearly,35.6812,139.7671),(middle,35.6812,139.7671),(far,35.70,139.7671);
  g:=public.group_meals(array[a,b],'UTC'); gid:=(g->>'group_id')::uuid;
  -- Earlier photo 25 min before a (its successor) but 55 min before the latest b: valid.
  perform public.join_meal_group(gid,earlier,'UTC');
  if (select array_agg(post_id order by position) from public.meal_group_posts where group_id=gid)<>array[earlier,a,b] then
   raise exception 'earlier join positions wrong: %',(select array_agg(post_id order by position) from public.meal_group_posts where group_id=gid);
  end if;
  -- In-between photo is within 30 min of both neighbours: valid.
  perform public.join_meal_group(gid,middle,'UTC');
  if (select array_agg(post_id order by position) from public.meal_group_posts where group_id=gid)<>array[earlier,a,middle,b] then
   raise exception 'in-between join positions wrong';
  end if;
  -- 35 min before its successor (earlier) is refused.
  begin perform public.join_meal_group(gid,tooearly,'UTC'); raise exception 'too-early photo joined'; exception when invalid_parameter_value then null; end;
  -- Within 30 min of its successor a, but >150 m away: refused.
  begin perform public.join_meal_group(gid,far,'UTC'); raise exception 'far neighbour joined'; exception when invalid_parameter_value then null; end;
 end $t$;
 select 'NEIGHBOUR_JOIN_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/NEIGHBOUR_JOIN_PASS/);
});
test('authenticated suggest stays read-only for an unjoined photo in an existing open group',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); g jsonb; gid uuid; base timestamptz:='2026-06-15T18:00:00Z'; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'a',base-interval '20 minutes','ready','everyone'),
   (p2,u,'b',base-interval '15 minutes','ready','everyone'),
   (p3,u,'c',base-interval '10 minutes','ready','everyone'),
   (p4,u,'d',base-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671),(p4,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  g:=public.suggest_meal_group(p4,'UTC');
  if g->>'action'<>'join' or (g->>'group_id')::uuid<>gid then raise exception 'authenticated join preview failed: %',g; end if;
  if (select count(*) from public.meal_group_posts where group_id=gid)<>3 then raise exception 'authenticated suggest mutated membership'; end if;
  perform set_config('role','postgres',true);
  if exists(select 1 from public.meal_group_questions where user_id=u and anchor_post_id=p1) then raise exception 'authenticated suggest wrote a question'; end if;
 end $t$;
 select 'AUTH_JOIN_PREVIEW_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/AUTH_JOIN_PREVIEW_PASS/);
});
test('service-role suggest auto-joins an open group; anchor suggestion returns the whole sitting; due notifications wait 30 real minutes',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); g jsonb; gid uuid; qid uuid; due jsonb; base timestamptz:='2026-06-15T18:00:00Z'; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'a',base-interval '20 minutes','ready','everyone'),
   (p2,u,'b',base-interval '15 minutes','ready','everyone'),
   (p3,u,'c',base-interval '10 minutes','ready','everyone'),
   (p4,u,'d',base-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671),(p4,35.6812,139.7671);
  -- Asking from the anchor (first photo) still sees the whole sitting.
  g:=public.suggest_meal_group(p1,'UTC');
  if g->>'action'<>'suggest' or (g->>'count')::int<>4 then raise exception 'anchor suggestion not whole sitting: %',g; end if;
  -- The notification tap is the anchor: the same full sitting is returned.
  g:=public.suggest_meal_group(p1,'UTC');
  if g->>'action'<>'suggest' or (g->>'count')::int<>4 then raise exception 'anchor tap suggestion failed: %',g; end if;
  -- Group the first three; service_role suggest auto-joins the 4th photo (action none).
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  g:=public.suggest_meal_group(p4,'UTC');
  if g->>'action'<>'join' then raise exception 'service-role auto-join must return join: %',g; end if;
  if (select count(*) from public.meal_group_posts where group_id=gid)<>4 then raise exception 'service-role auto-join failed'; end if;
  -- A retroactive log (old eaten_at, new question) waits 30 real minutes before it is due.
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  update public.profiles set group_notify=true where id=u;
  perform public.split_meal_group(gid,'UTC');
  perform set_config('role','service_role',true);
  delete from public.meal_group_dismissals where user_id=u;
  delete from public.meal_group_questions where user_id=u;
  insert into public.meal_group_questions(user_id,anchor_post_id,post_ids,last_photo_at,due_at,sent_at,created_at)
   values(u,p1,array[p1,p2,p3],now()-interval '2 hours',now()-interval '2 hours',null,now()) returning id into qid;
  perform set_config('role','authenticated',true);
  perform set_config('role','service_role',true);
  due:=public.due_meal_group_notifications();
  if jsonb_array_length(due)<>0 then raise exception 'new question notified immediately: %',due; end if;
  update public.meal_group_questions set created_at=now()-interval '31 minutes' where id=qid;
  due:=public.due_meal_group_notifications();
  if jsonb_array_length(due)<>1 or (due->0->>'id')::uuid<>qid then raise exception 'old-enough question not due: %',due; end if;
  perform set_config('role','authenticated',true);
 end $t$;
 select 'SERVICE_JOIN_ANCHOR_DUE_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/SERVICE_JOIN_ANCHOR_DUE_PASS/);
});
test('a photo still in screening leaves the group shown; the card leaves out that photo',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); g jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  select id into o from public.profiles where id<>u order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '10 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  insert into public.post_media(id,post_id,storage_path,kind,position) values(m1,p1,u::text||'/'||p1::text||'/0.jpg','photo',0),(m2,p2,u::text||'/'||p2::text||'/0.jpg','photo',0);
  g:=public.group_meals(array[p1,p2],'UTC');
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))<>2 then raise exception 'owner group links missing'; end if;
  -- #2019: a photo still in screening holds back itself, not the group.
  perform set_config('role','postgres',true);
  update public.post_photo_screens set verdict='unknown',source_sha256=repeat('a',64),decided_at=null where media_id=m1;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))<>2 then raise exception 'group lost for another user'; end if;
  if exists(select 1 from public.read_public_meals(array[p1,p2]) c where position(m1::text in c::text)>0) then raise exception 'held photo sent'; end if;
  perform set_config('role','anon',true);
  perform set_config('request.jwt.claims','{}',true);
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))<>2 then raise exception 'group lost signed out'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))<>2 then raise exception 'owner lost group links while screening'; end if;
  -- Once screening clears it is visible to others again.
  perform set_config('role','postgres',true);
  update public.post_photo_screens set verdict='none',source_sha256=repeat('b',64),decided_at=now() where media_id in (m1,m2);
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  if jsonb_array_length(public.public_meal_group_links(array[p1,p2]))<>2 then raise exception 'cleared group still hidden'; end if;
 end $t$;
 select 'SCREENED_GROUP_AND_JOIN_OWNER_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/SCREENED_GROUP_AND_JOIN_OWNER_PASS/);
});
test('duplicate ids are refused; a soft-deleted group cannot take a live photo until restored',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); g jsonb; gid uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'a',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'b',now()-interval '10 minutes','ready','everyone'),
   (p3,u,'c',now()-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  begin perform public.group_meals(array[p1,p1],'UTC'); raise exception 'duplicate ids accepted'; exception when invalid_parameter_value then null; end;
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  -- Soft-delete the group; a live photo must not join it.
  perform public.delete_post(p1,array[]::text[]);
  begin perform public.join_meal_group(gid,p3,'UTC'); raise exception 'live photo joined a deleted group'; exception when insufficient_privilege then null; end;
  -- Restore brings the group back and the join works again.
  perform public.restore_post(p1);
  perform public.join_meal_group(gid,p3,'UTC');
  if (select count(*) from public.meal_group_posts where group_id=gid)<>3 then raise exception 'join after restore failed'; end if;
 end $t$;
 select 'DELETED_GROUP_DUPLICATE_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/DELETED_GROUP_DUPLICATE_PASS/);
});
test('Edit time on a grouped member uses the group first-photo baseline; other users cannot probe another user group',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); t0 timestamptz:='2026-06-15T18:00:00Z'; g jsonb; gid uuid; r jsonb; begin
  select owner,other into u,o from _meal_group_fixture;
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'first',t0,'ready','everyone'),
   (p2,u,'second',t0+interval '10 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  -- Page shows the first photo time (t0). Moving it to t0+5m shifts both by +5m.
  r:=public.shift_meal_eaten_at(p2,t0+interval '5 minutes','UTC');
  if (r->>'updated')::int<>2 then raise exception 'shift count wrong: %',r; end if;
  if (select eaten_at from public.posts where id=p1)<>t0+interval '5 minutes' then raise exception 'first photo not shifted from group baseline'; end if;
  if (select eaten_at from public.posts where id=p2)<>t0+interval '15 minutes' then raise exception 'second photo shift wrong'; end if;
  -- Another user passing the grouped post cannot learn it is grouped (42501, not PT409).
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',o::text,true);
  declare op uuid:=gen_random_uuid(); begin
   insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(op,o,'other',t0+interval '30 minutes','ready','everyone');
   insert into public.post_locations(post_id,lat,lng) values(op,35.6812,139.7671);
   begin perform public.group_meals(array[p1,op],'UTC'); raise exception 'other user grouped owner post'; exception when insufficient_privilege then null; end;
  end;
  -- Another user's own group cannot be given the owner's grouped post with PT409; it is refused as invalid.
  declare o1 uuid:=gen_random_uuid(); o2 uuid:=gen_random_uuid(); g2 uuid; begin
   insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values(o1,o,'o1',t0+interval '40 minutes','ready','everyone'),(o2,o,'o2',t0+interval '42 minutes','ready','everyone');
   insert into public.post_locations(post_id,lat,lng) values(o1,35.6812,139.7671),(o2,35.6812,139.7671);
   g2:=(public.group_meals(array[o1,o2],'UTC')->>'group_id')::uuid;
   begin perform public.join_meal_group(g2,p1,'UTC'); raise exception 'other user joined owner grouped post'; exception when invalid_parameter_value then null; end;
  end;
 end $t$;
 select 'SHIFT_BASELINE_AND_GROUP_SCOPE_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/SHIFT_BASELINE_AND_GROUP_SCOPE_PASS/);
});
test('removing an earlier photo that joined at position 0 renumbers the remaining members',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); g jsonb; gid uuid; pos int[]; m jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'first',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'second',now()-interval '10 minutes','ready','everyone'),
   (p3,u,'third',now()-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  g:=public.group_meals(array[p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  -- An earlier photo joins and takes position 0.
  perform public.join_meal_group(gid,p1,'UTC');
  select array_agg(position order by position) into pos from public.meal_group_posts where group_id=gid;
  if pos<>array[0,1,2] then raise exception 'join did not place earlier photo at 0: %',pos; end if;
  -- Removing it leaves no gap and the earliest remaining photo is position 0.
  perform public.remove_meal_from_group(p1);
  select array_agg(position order by position) into pos from public.meal_group_posts where group_id=gid;
  if pos<>array[0,1] then raise exception 'remove left a position gap: %',pos; end if;
  if (select post_id from public.meal_group_posts where group_id=gid and position=0)<>p2 then raise exception 'representative is not the earliest remaining photo'; end if;
  -- The owner map counts the remaining group once (representative at position 0)
  -- plus the removed photo as its own separate meal: 2 meals, not 3.
  m:=public.map_my_places();
  if (select coalesce(sum((e->>'count')::int),0) from jsonb_array_elements(m->'places') e)<>2 then raise exception 'map counted the group wrong: %',m; end if;
  if (select count(*) from jsonb_array_elements(m->'places') e, jsonb_array_elements(e->'meals') x where (x->>'id')::uuid=p3)<>0 then raise exception 'map listed a non-representative group member: %',m; end if;
 end $t$;
 select 'REMOVE_RENUMBER_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/REMOVE_RENUMBER_PASS/);
});

test('map counts a group whose first photo is not ready once, at its earliest ready photo',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); gid uuid; m jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'first',now()-interval '20 minutes','needs_input','everyone'),
   (p2,u,'second',now()-interval '10 minutes','ready','everyone'),
   (p3,u,'third',now()-interval '5 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  insert into public.meal_groups(id,user_id) values(gen_random_uuid(),u);
  select id into gid from public.meal_groups where user_id=u order by created_at desc limit 1;
  insert into public.meal_group_posts(group_id,post_id,user_id,position) values
   (gid,p1,u,0),(gid,p2,u,1),(gid,p3,u,2);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  m:=public.map_my_places();
  if (select coalesce(sum((e->>'count')::int),0) from jsonb_array_elements(m->'places') e)<>1 then raise exception 'map count wrong: %',m; end if;
  if (select count(*) from jsonb_array_elements(m->'places') e, jsonb_array_elements(e->'meals') x where (x->>'id')::uuid=p2)<>1 then raise exception 'map did not list the group at its earliest ready photo: %',m; end if;
 end $t$;
 select 'MAP_READY_FALLBACK_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MAP_READY_FALLBACK_PASS/);
});

test('shift_meal_eaten_at refuses 10 minutes ahead and accepts 4 minutes ahead on single and grouped meals',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); g jsonb; gid uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',u::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'solo',now()-interval '30 minutes','ready','everyone'),
   (p2,u,'pair-a',now()-interval '20 minutes','ready','everyone'),
   (gen_random_uuid(),u,'pair-b',now()-interval '19 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng)
   select id,35.6812,139.7671 from public.posts where user_id=u and caption like 'pair%';
  begin perform public.shift_meal_eaten_at(p1,now()+interval '10 minutes','UTC'); raise exception 'solo future allowed'; exception when invalid_parameter_value then null; end;
  if (public.shift_meal_eaten_at(p1,now()+interval '4 minutes','UTC')->>'updated')::int<>1 then raise exception 'solo near future refused'; end if;
  g:=public.group_meals((select array_agg(id order by eaten_at) from public.posts where user_id=u and caption like 'pair-%'),'UTC');
  gid:=(g->>'group_id')::uuid;
  begin perform public.shift_meal_eaten_at(p2,now()+interval '10 minutes','UTC'); raise exception 'group future allowed'; exception when invalid_parameter_value then null; end;
  if (public.shift_meal_eaten_at(p2,now()+interval '4 minutes','UTC')->>'updated')::int<>2 then raise exception 'group near future refused'; end if;
 end $t$;
 select 'SHIFT_FUTURE_WINDOW_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/SHIFT_FUTURE_WINDOW_PASS/);
});

test('owner_mcp_get_feed and owner_mcp_get_meal read member_content once per group member',()=>{
 const body=`select case when (
  (select count(*)::int from regexp_matches((select prosrc from pg_proc where proname = 'owner_mcp_get_feed'), 'member_content as', 'g')) = 1
 ) and (
  (select count(*)::int from regexp_matches((select prosrc from pg_proc where proname = 'owner_mcp_get_meal'), 'member_content as', 'g')) = 1
 ) then 'OWNER_MCP_SINGLE_MEMBER_CONTENT_PASS' end;`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/OWNER_MCP_SINGLE_MEMBER_CONTENT_PASS/);
});

test('owner_mcp_get_feed merges grouped items and photos on the representative card',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; adm uuid:=gen_random_uuid(); tok uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid();
  m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); i1 uuid:=gen_random_uuid(); i2 uuid:=gen_random_uuid();
  g jsonb; feed jsonb; posts jsonb; begin
  select owner into u from _meal_group_fixture;
  insert into auth.users(id) values(adm);
  insert into public.profiles(id,handle,role) values(adm,'ownadm-'||substr(adm::text,1,8),'owner');
  insert into public.agent_tokens(user_id,name,token_hash,token_last4,mode,access_kind) values
   (adm,'Owner agent',repeat('a',64),'abcd','read_only','owner') returning id into tok;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'first',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'second',now()-interval '18 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  insert into public.post_media(id,post_id,storage_path,kind,position) values
   (m1,p1,u::text||'/'||p1::text||'/0.jpg','photo',0),(m2,p2,u::text||'/'||p2::text||'/0.jpg','photo',0);
  perform set_config('role','postgres',true);
  update public.post_photo_screens set verdict='none',source_sha256=repeat('c',64),decided_at=now() where media_id in (m1,m2);
  insert into public.post_items(id,post_id,name,portion_text,portion_grams,source) values
   (i1,p1,'Rice','100 g',100,'user'),(i2,p2,'Tea','200 ml',200,'user');
  perform set_config('role','authenticated',true);
  g:=public.group_meals(array[p1,p2],'UTC');
  perform set_config('role','postgres',true);
  insert into public.follows(follower_id,followee_id,status,accepted_at) values(adm,u,'accepted',now()) on conflict do nothing;
  perform set_config('role','service_role',true);
  feed:=public.owner_mcp_get_feed(adm,tok,'get_feed',adm,null,null,20);
  posts:=feed->'posts';
  if jsonb_array_length(posts)<>1 then raise exception 'feed length wrong: %',posts; end if;
  if (posts->0->>'id')<>p1::text then raise exception 'feed rep wrong: %',posts->0->>'id'; end if;
  if jsonb_array_length(posts->0->'items')<>2 then raise exception 'items not merged: %',posts->0->'items'; end if;
  if jsonb_array_length(posts->0->'photos')<>2 then raise exception 'photos not merged: %',posts->0->'photos'; end if;
  if posts->0->'group'->>'id' is null or jsonb_array_length(posts->0->'group'->'post_ids')<>2 then raise exception 'group meta wrong: %',posts->0->'group'; end if;
  -- #1972: a member the caller may not see is not named either.
  perform set_config('role','postgres',true);update public.posts set deleted_at=now() where id=p2;perform set_config('role','service_role',true);
  feed:=public.owner_mcp_get_feed(adm,tok,'get_feed',adm,null,null,20);
  if feed->'posts'->0->'group'->'post_ids'<>jsonb_build_array(p1) then raise exception 'feed names a hidden member: %',feed->'posts'->0->'group'; end if;
  feed:=public.owner_mcp_get_meal(adm,tok,'get_meal',p1);
  if feed->'group'->'post_ids'<>jsonb_build_array(p1) then raise exception 'meal names a hidden member: %',feed->'group'; end if;
 end $t$;
 select 'OWNER_MCP_FEED_MERGE_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/OWNER_MCP_FEED_MERGE_PASS/);
});

test('removing down to one photo prunes meal_groups and share links; raw deletes do too',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); g jsonb; gid uuid; sha text:=repeat('d',64); cipher text:=repeat('A',16)||'.'||repeat('B',51); begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'prune-a',now()-interval '30 minutes','ready','everyone'),
   (p2,u,'prune-b',now()-interval '25 minutes','ready','everyone'),
   (p3,u,'prune-c',now()-interval '20 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform public.replace_meal_group_share_link(gid,u,sha,cipher,'v1',true);
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform public.remove_meal_from_group(p1);
  perform public.remove_meal_from_group(p2);
  perform set_config('role','service_role',true);
  if exists(select 1 from public.meal_groups where id=gid) then raise exception 'meal_groups row left after removes'; end if;
  if exists(select 1 from public.meal_group_share_links where group_id=gid) then raise exception 'share link left after removes'; end if;
  perform set_config('role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform public.replace_meal_group_share_link(gid,u,sha,cipher,'v1',true);
  perform set_config('role','postgres',true);
  delete from public.meal_group_posts where group_id=gid;
  if exists(select 1 from public.meal_groups where id=gid) then raise exception 'meal_groups row left after raw delete'; end if;
  if exists(select 1 from public.meal_group_share_links where group_id=gid) then raise exception 'share link left after raw delete'; end if;
 end $t$;
 select 'GROUP_PRUNE_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/GROUP_PRUNE_PASS/);
});

test('delete_post on a grouped meal soft-deletes every member without media_cleanup jobs; restore brings group back',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); g jsonb; gid uuid; n int; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  select id into o from public.profiles where id<>u order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '30 minutes','ready','everyone'),
   (p2,u,'two',now()-interval '25 minutes','ready','everyone'),
   (p3,u,'three',now()-interval '20 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  insert into public.post_media(post_id,storage_path,kind,position) values
   (p1,u||'/'||p1::text||'/0.jpg','photo',0),
   (p2,u||'/'||p2::text||'/0.jpg','photo',0),
   (p3,u||'/'||p3::text||'/0.jpg','photo',0);
  g:=public.group_meals(array[p1,p2,p3],'UTC'); gid:=(g->>'group_id')::uuid;
  if public.delete_post(p1,array[u||'/'||p1::text||'/0.jpg']) is not true then raise exception 'owner delete failed'; end if;
  perform set_config('role','postgres',true);
  if (select count(*) from public.posts where id in (p1,p2,p3) and deleted_at is null)<>0 then raise exception 'group not soft-deleted'; end if;
  select count(*) into n from public.jobs where kind='media_cleanup' and payload->>'deleted_post_id' in (p1::text,p2::text,p3::text);
  if n<>0 then raise exception 'unexpected cleanup jobs: %',n; end if;
  if (select count(*) from public.post_media where post_id in (p1,p2,p3))<>3 then raise exception 'post_media rows lost on soft delete'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  if public.restore_post(p1) is not true then raise exception 'restore failed'; end if;
  if (select count(*) from public.posts where id in (p1,p2,p3) and deleted_at is null)<>3 then raise exception 'restore did not clear deleted_at'; end if;
  if (select count(*) from public.meal_group_posts where group_id=gid)<>3 then raise exception 'group membership lost'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  if public.delete_post(p2,array[]::text[]) is not false then raise exception 'other owner deleted grouped meal'; end if;
 end $t$;
 select 'GROUP_DELETE_SOFT_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/GROUP_DELETE_SOFT_PASS/);
});

test('record_meal_group_push_result keeps claim lease as backoff until terminal outcome',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid();
  q uuid:=gen_random_uuid(); c jsonb; qid uuid; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  update public.profiles set group_notify=true where id=u;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'pb1',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'pb2',now()-interval '18 minutes','ready','everyone'),
   (p3,u,'pb3',now()-interval '16 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671);
  perform set_config('role','postgres',true);
  insert into public.meal_group_questions(id,user_id,anchor_post_id,post_ids,last_photo_at,due_at,created_at) values
   (q,u,p1,array[p1,p2,p3],now()-interval '16 minutes',now()-interval '5 minutes',now()-interval '35 minutes');
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('role','service_role',true);
  c:=public.claim_due_meal_group_notification();
  if c is null then raise exception 'initial claim missing'; end if;
  qid:=(c->>'id')::uuid;
  if public.record_meal_group_push_result(qid,0,false) is not true then raise exception 'fail 1 not recorded'; end if;
  if public.claim_due_meal_group_notification() is not null then raise exception 'reclaimed within backoff window'; end if;
  update public.meal_group_questions set send_claimed_at=clock_timestamp()-interval '16 minutes' where id=qid;
  c:=public.claim_due_meal_group_notification();
  if c is null or (c->>'id')::uuid<>qid then raise exception 'not reclaimable after backoff: %',c; end if;
  if public.record_meal_group_push_result(qid,0,false) is not true then raise exception 'fail 2 not recorded'; end if;
  if public.record_meal_group_push_result(qid,0,false) is not true then raise exception 'fail 3 not recorded'; end if;
  if (select push_outcome from public.meal_group_questions where id=qid)<> 'failed' then raise exception 'third failure not terminal'; end if;
  if (select send_claimed_at from public.meal_group_questions where id=qid) is not null then raise exception 'terminal failure still leased'; end if;
 end $t$;
 select 'GROUP_PUSH_BACKOFF_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/GROUP_PUSH_BACKOFF_PASS/);
});

test('read_meal_group_notifications lists sent or terminal push outcomes only',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid();
  q_wait uuid:=gen_random_uuid(); q_nop uuid:=gen_random_uuid(); q_fail uuid:=gen_random_uuid(); q_ok uuid:=gen_random_uuid();
  list jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'n1',now()-interval '20 minutes','ready','everyone'),
   (p2,u,'n2',now()-interval '18 minutes','ready','everyone'),
   (p3,u,'n3',now()-interval '16 minutes','ready','everyone'),
   (p4,u,'n4',now()-interval '14 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values (p1,35.6812,139.7671),(p2,35.6812,139.7671),(p3,35.6812,139.7671),(p4,35.6812,139.7671);
  perform set_config('role','postgres',true);
  insert into public.meal_group_questions(id,user_id,anchor_post_id,post_ids,last_photo_at,due_at,created_at) values
   (q_wait,u,p1,array[p1,p2,p3],now()-interval '16 minutes',now()-interval '5 minutes',now()-interval '35 minutes'),
   (q_nop,u,p2,array[p1,p2,p3],now()-interval '16 minutes',now()-interval '5 minutes',now()-interval '35 minutes'),
   (q_fail,u,p3,array[p1,p2,p3],now()-interval '16 minutes',now()-interval '5 minutes',now()-interval '35 minutes'),
   (q_ok,u,p4,array[p1,p2,p3,p4],now()-interval '14 minutes',now()-interval '5 minutes',now()-interval '34 minutes');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  list:=public.read_meal_group_notifications();
  if jsonb_array_length(list)<>0 then raise exception 'pending push hid from notifications: %',list; end if;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  perform set_config('role','service_role',true);
  if public.record_meal_group_push_result(q_nop,0,true) is not true then raise exception 'no_push record failed'; end if;
  if public.record_meal_group_push_result(q_fail,0,false) is not true then raise exception 'fail attempt 1 failed'; end if;
  if public.record_meal_group_push_result(q_fail,0,false) is not true then raise exception 'fail attempt 2 failed'; end if;
  if public.record_meal_group_push_result(q_fail,0,false) is not true then raise exception 'fail attempt 3 failed'; end if;
  if public.record_meal_group_push_result(q_ok,1,false) is not true then raise exception 'delivered record failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  list:=public.read_meal_group_notifications();
  if jsonb_array_length(list)<>3 then raise exception 'expected 3 notifications, got %',list; end if;
  if not exists(select 1 from jsonb_array_elements(list) e where e->>'id'=q_nop::text and e->>'push_outcome'='no_push' and e->>'sent_at' is null) then
   raise exception 'no_push row missing: %',list;
  end if;
  if not exists(select 1 from jsonb_array_elements(list) e where e->>'id'=q_fail::text and e->>'push_outcome'='failed') then
   raise exception 'failed row missing: %',list;
  end if;
  if not exists(select 1 from jsonb_array_elements(list) e where e->>'id'=q_ok::text and e->>'sent_at' is not null and (e->>'push_outcome') is null) then
   raise exception 'sent row missing: %',list;
  end if;
 end $t$;
 select 'GROUP_PUSH_READ_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/GROUP_PUSH_READ_PASS/);
});

test('#1966 signed out: an Everyone group is read whole; one Followers meal hides the group and itself',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); begin
  select owner into u from _meal_group_fixture;
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone'),(p2,u,'two',now()-interval '10 minutes','ready','everyone');
  insert into public.post_locations(post_id,lat,lng) values(p1,35.6812,139.7671),(p2,35.6812,139.7671);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  perform public.group_meals(array[p1,p2],'UTC');
  perform set_config('role','anon',true);perform set_config('request.jwt.claims','{}',true);
  if jsonb_array_length(public.public_meal_group_links(array[p1]))<>2 or (select count(*) from public.read_public_meals(array[p1,p2]))<>2 then raise exception 'Everyone group incomplete signed out'; end if;
  perform set_config('role','postgres',true);update public.posts set visibility='followers' where id=p2;
  perform set_config('role','anon',true);
  if jsonb_array_length(public.public_meal_group_links(array[p1]))<>0 then raise exception 'mixed group revealed signed out'; end if;
  if (select array_agg(m->>'id') from public.read_public_meals(array[p1,p2]) m)<>array[p1::text] then raise exception 'Followers meal revealed signed out'; end if;
 end $t$;
 select 'SIGNED_OUT_GROUP_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/SIGNED_OUT_GROUP_PASS/);
});
