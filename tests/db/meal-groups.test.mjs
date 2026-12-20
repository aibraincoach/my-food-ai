// SUPABASE_DB_URL=<isolated migrated database> node --test tests/db/meal-groups.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
function run(sql){
 const r=spawnSync('psql',['-XqAt','--dbname',process.env.SUPABASE_DB_URL,'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';"+sql+'rollback;',encoding:'utf8',timeout:20000});
 return r;
}
const fixture=`
do $f$ declare u uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); begin
 insert into auth.users(id) values(u),(o);
 insert into public.profiles(id,handle) values(u,'grp_'||substr(u::text,1,8)),(o,'grp_'||substr(o::text,1,8));
end $f$;
`;
test('group, repeat, join, remove one and split with the 30-minute, 150 m and midnight rules',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; o uuid; p1 uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); p3 uuid:=gen_random_uuid(); p4 uuid:=gen_random_uuid(); far uuid:=gen_random_uuid(); gap uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); g jsonb; gid uuid; n int; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  select id into o from public.profiles where id<>u order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,render_time_zone) values
   (p1,u,'one',now()-interval '20 minutes','ready','everyone','UTC'),
   (p2,u,'two',now()-interval '18 minutes','ready','everyone','UTC'),
   (p3,u,'three',now()-interval '16 minutes','ready','everyone','UTC'),
   (p4,u,'four',now()-interval '14 minutes','ready','everyone','UTC'),
   (far,u,'far',now()-interval '15 minutes','ready','everyone','UTC'),
   (gap,u,'gap',now()-interval '100 minutes','ready','everyone','UTC');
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
  g:=public.split_meal_group(gid);
  if g->>'split'<>'true' or exists(select 1 from public.meal_group_posts where group_id=gid) then raise exception 'split failed'; end if;
  if public.split_meal_group(gid)->>'split'<>'false' then raise exception 'repeat split was not idempotent'; end if;
  -- Different audiences cannot group.
  update public.posts set visibility='only_me' where id=p4;
  begin perform public.group_meals(array[p1,p4],'UTC'); raise exception 'mixed audience grouped'; exception when invalid_parameter_value then null; end;
  update public.posts set visibility='everyone' where id=p4;
  -- Two photos group; one does not.
  begin perform public.group_meals(array[p1],'UTC'); raise exception 'one photo grouped'; exception when invalid_parameter_value then null; end;
  -- Another person cannot group or split.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  begin perform public.group_meals(array[p1,p2],'UTC'); raise exception 'other user grouped'; exception when insufficient_privilege then null; end;
  g:=public.group_meals(array[p1,p2],'UTC'); gid:=(g->>'group_id')::uuid;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',o,'role','authenticated')::text,true);
  if public.split_meal_group(gid)->>'split'<>'false' then raise exception 'other user split'; end if;
  if exists(select 1 from public.meal_groups where id=gid) is not true then raise exception 'other user dissolved'; end if;
 end $t$;
 select 'MEAL_GROUPS_PASS';`;
 const r=run(body);
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/MEAL_GROUPS_PASS/);
});
test('midnight, missing place and account deletion rules hold',()=>{
 const body=`${fixture}
 do $t$ declare u uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); g jsonb; begin
  select id into u from public.profiles where handle like 'grp_%' order by created_at desc limit 1;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',u,'role','authenticated')::text,true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility,render_time_zone) values
   (a,u,'late',date_trunc('day',now() at time zone 'UTC')+interval '23 hours 50 minutes','ready','everyone','UTC'),
   (b,u,'early',date_trunc('day',now() at time zone 'UTC')+interval '1 day 10 minutes','ready','everyone','UTC'),
   (c,u,'noplace',now()-interval '5 minutes','ready','everyone','UTC');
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
