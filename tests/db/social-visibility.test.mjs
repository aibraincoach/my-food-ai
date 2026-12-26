// Projection fixtures explicitly use SQL-only safe/dummy-digest photos; byte-serving and pending/flagged controls live in screening tests.
// Run against the owned disposable migrated stack with npm run test:db.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {writeFileSync as requireWritePlanFile} from 'node:fs';
const requireWritePlan=(path,value)=>requireWritePlanFile(path,JSON.stringify(value,null,2));
const connection=()=>{const value=process.env.TEST_SQL_DATABASE_URL;assert.ok(value,'Disposable TEST_SQL_DATABASE_URL required');const url=new URL(value);assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','Disposable test stack marker required');assert.ok(['localhost','127.0.0.1','[::1]'].includes(url.hostname),'Only the owned loopback disposable database');return value;};
const run=body=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input:'begin;set local statement_timeout=\'10s\';\n'+body+'\nrollback;',encoding:'utf8',timeout:15000});
const actor=id=>`set local role authenticated;select set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',true);`;
const fixture=()=>{const owner=randomUUID(),follower=randomUUID(),pending=randomUUID(),stranger=randomUUID(),tag=owner.slice(0,8),ids=[owner,follower,pending,stranger],posts=Object.fromEntries(['only_me','followers','everyone'].map(level=>[level,randomUUID()]));return{owner,follower,pending,stranger,tag,posts,sql:`insert into auth.users(id)values${ids.map(id=>`('${id}')`).join(',')};insert into public.profiles(id,handle)values${ids.map((id,index)=>`('${id}','social_${tag}_${index}')`).join(',')};insert into public.posts(id,user_id,caption,visibility,status)values${Object.entries(posts).map(([level,id])=>`('${id}','${owner}','${level}','${level}','ready')`).join(',')};insert into public.follows(follower_id,followee_id,status)values('${follower}','${owner}','accepted'),('${pending}','${owner}','pending');`};};
const check=(expression,message)=>`do $$begin if (${expression}) is not true then raise exception '${message}';end if;end$$;`;
test('the bounded Following projection is empty for no or pending follows and accepted empty people, present for accepted visible meals',()=>{
 const f=fixture(),emptyOwner=randomUUID(),count=`(select count(*) from public.read_social_cards(p_limit=>1))`;
 let sql=f.sql+actor(f.stranger)+check(`${count}=0`,'No follows must have no Following meal');
 sql+=actor(f.pending)+check(`${count}=0`,'Pending follows must have no Following meal');
 sql+=`reset role;insert into auth.users(id)values('${emptyOwner}');insert into public.profiles(id,handle)values('${emptyOwner}','social_empty_${f.tag}');insert into public.follows(follower_id,followee_id,status)values('${f.pending}','${emptyOwner}','accepted');`;
 sql+=actor(f.pending)+check(`${count}=0`,'Accepted empty person must have no Following meal');
 sql+=actor(f.follower)+check(`${count}=1`,'Accepted visible meals must yield one bounded Following row');
 run(sql);
});
test('the card projection returns the exact visibility matrix while all other-owner base reads remain empty',()=>{
 const f=fixture();let sql=f.sql;
 for(const[id,allowed]of[[f.owner,['only_me','followers','everyone']],[f.follower,['followers','everyone']],[f.pending,['everyone']],[f.stranger,['everyone']]]){
  sql+=actor(id);
  for(const[level,postId]of Object.entries(f.posts))sql+=check(`(select count(*)from public.read_social_cards('${postId}'))=${allowed.includes(level)?1:0}`,'Wrong projected visibility matrix');
  if(id===f.owner)sql+=check(`(select count(*)from public.posts where user_id='${f.owner}')=3`,'Owner base posts missing');
  if(id!==f.owner)sql+=check(`not exists(select 1 from public.posts where user_id='${f.owner}')`,'Other-owner base posts exposed');
  sql+='reset role;';
 }
 sql+=actor(f.follower)+check(`(select array_agg(card->>'id' order by card->>'id')from public.read_social_cards()card)=array[${[f.posts.followers,f.posts.everyone].sort().map(id=>`'${id}'`).join(',')}]::text[]`,'Social list ids differ');
 sql+='reset role;'+actor(f.pending)+check('not exists(select 1 from public.read_social_cards())','Pending social list exposed');
 sql+='reset role;'+actor(f.stranger)+check('not exists(select 1 from public.read_social_cards())','Stranger social list exposed');
 sql+="reset role;set local role anon;select set_config('request.jwt.claims','{}',true);"+check(`(select count(*)from public.posts where id in(${Object.values(f.posts).map(id=>`'${id}'`).join(',')}))=0`,'Signed-out meal leak');
 sql+="do $$begin begin perform * from public.read_social_cards();raise exception 'Anonymous card read allowed';exception when insufficient_privilege then null;end;end$$;";run(sql);
});
test('shared card fields are exact, and item/nutrition/media/thread base reads all stay private',()=>{
 const f=fixture(),items=Object.values(f.posts).map(()=>randomUUID());let sql=f.sql;
 Object.values(f.posts).forEach((id,index)=>{sql+=`insert into public.post_items(id,post_id,name,source)values('${items[index]}','${id}','Fixture food','model');insert into public.item_nutrition(post_item_id,calories,micronutrients)values('${items[index]}',10,'[{"nutrientId":1051,"nutrientName":"Water","unitName":"g","value":12,"source_ref":"private-source"},{"nutrientId":1004,"nutrientName":"Fat","unitName":"g","value":3}]'::jsonb);insert into public.post_media(post_id,storage_path,kind)values('${id}','${f.owner}/${id}/fixture.jpg','photo');update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where media_id in(select id from public.post_media where storage_path='${f.owner}/${id}/fixture.jpg');insert into public.post_comments(post_id,author,body)values('${id}','user','Private correction');insert into public.post_locations(post_id,lat,lng)values('${id}',12,34);`;});
 sql+=actor(f.owner);
 for(const table of ['post_items','post_media','post_comments','post_locations'])sql+=check(`(select count(*)from public.${table} where post_id in(${Object.values(f.posts).map(id=>`'${id}'`).join(',')}))=3`,table+' owner base rows missing');
 sql+=check(`(select count(*)from public.item_nutrition where post_item_id in(${items.map(id=>`'${id}'`).join(',')}))=3`,'Owner nutrition missing')+'reset role;';
 for(const id of [f.follower,f.pending,f.stranger]){
  sql+=actor(id);
  for(const table of ['post_items','post_media','post_comments','post_locations'])sql+=check(`(select count(*)from public.${table} where post_id in(${Object.values(f.posts).map(id=>`'${id}'`).join(',')}))=0`,table+' base exposed');
  sql+=check(`(select count(*)from public.item_nutrition where post_item_id in(${items.map(id=>`'${id}'`).join(',')}))=0`,'Nutrition base exposed');
  sql+='reset role;';
 }
 const keys=['id','handle','avatar_url','eaten_at','caption','visibility','photos','items','numbers','pending_photos'].sort();
 sql+=actor(f.follower)+check(`(select array_agg(key order by key)from public.read_social_cards('${f.posts.followers}')card,cross join lateral jsonb_object_keys(card)key)=array[${keys.map(key=>`'${key}'`).join(',')}]::text[]`,'Card fields widened');
 sql=sql.replace('card,cross join lateral','card cross join lateral');
 sql+=check(`(select (card->'items'->0->>'id')='${items[1]}' and (card->'items'->0->>'calories')::numeric=10 from public.read_social_cards('${f.posts.followers}')card)`,'Card item or nutrition missing');
 const itemKeys=['id','name','portion_text','portion_grams','count_text','not_eaten_grams','not_eaten_calories','not_eaten_count_text','calories','protein_g','carbs_g','fat_g','fibre_g','sugar_g','sodium_mg','micronutrients','source_ref','resolution'].sort();
 const photoKeys=['url','width','height','not_eaten'].sort(),waterKeys=['nutrientId','nutrientName','unitName','value'].sort();
 for(const[path,keys,label]of[["card->'items'->0",itemKeys,'Item'],["card->'photos'->0",photoKeys,'Photo'],["card->'items'->0->'micronutrients'->0",waterKeys,'Water nutrient']])sql+=check(`(select array_agg(key order by key)from public.read_social_cards('${f.posts.followers}')card cross join lateral jsonb_object_keys(${path})key)=array[${keys.map(key=>`'${key}'`).join(',')}]::text[]`,label+' fields widened');
 sql+=check(`(select card->'items'->0->'micronutrients'='[{"nutrientId":1051,"nutrientName":"Water","unitName":"g","value":12}]'::jsonb from public.read_social_cards('${f.posts.followers}')card)`,'Non-water nutrient or private metadata exposed');
 sql+=check(`(select card->'photos'->0->>'url' not like '%${f.owner}%' and card->'photos'->0->>'url' not like '%${f.posts.followers}%' from public.read_social_cards('${f.posts.followers}')card)`,'Photo address exposes owner or meal');run(sql);
});
test('a requester cannot approve itself, change identities, or follow itself; followee approval and removal work',()=>{
 const f=fixture();let sql=f.sql+actor(f.pending);
 sql+=`do $$begin begin insert into public.follows(follower_id,followee_id,status)values('${f.pending}','${f.stranger}','accepted');raise exception 'Accepted insert allowed';exception when insufficient_privilege then null;end;end$$;`;
 sql+=`update public.follows set status='accepted' where follower_id='${f.pending}' and followee_id='${f.owner}';`+check(`(select status from public.follows where follower_id='${f.pending}' and followee_id='${f.owner}')='pending'`,'Requester self-approved');
 sql+=`do $$begin begin update public.follows set followee_id='${f.stranger}' where follower_id='${f.pending}';raise exception 'Follow identity changed';exception when insufficient_privilege then null;end;begin insert into public.follows(follower_id,followee_id)values('${f.pending}','${f.pending}');raise exception 'Self-follow allowed';exception when check_violation then null;end;end$$;`;
 sql+='reset role;'+actor(f.owner)+`update public.follows set status='accepted' where follower_id='${f.pending}' and followee_id='${f.owner}';`+check(`(select status from public.follows where follower_id='${f.pending}' and followee_id='${f.owner}')='accepted'`,'Followee could not approve')+`delete from public.follows where follower_id='${f.pending}' and followee_id='${f.owner}';`+check(`not exists(select 1 from public.follows where follower_id='${f.pending}' and followee_id='${f.owner}')`,'Followee could not remove');run(sql);
});
test('new accounts default to Everyone, new meals inherit chosen audience, and earlier-meal changes stay owner-scoped',()=>{
 const f=fixture(),otherMeal=randomUUID(),inherited=randomUUID();let sql=f.sql+`insert into public.posts(id,user_id,status,visibility)values('${otherMeal}','${f.stranger}','ready','only_me');`;
 sql+=actor(f.owner)+check(`(select default_visibility from public.profiles where id='${f.owner}')='everyone'`,'New account default does not match Everyone')+`update public.profiles set default_visibility='followers' where id='${f.owner}';insert into public.posts(id,user_id,status)values('${inherited}','${f.owner}','ready');`+check(`(select visibility from public.posts where id='${inherited}')='followers'`,'New meal ignored default')+`select public.apply_my_meal_visibility('everyone');`+check(`not exists(select 1 from public.posts where user_id='${f.owner}' and visibility<>'everyone')`,'Earlier meals not updated');
 sql+='reset role;'+check(`(select visibility from public.posts where id='${otherMeal}')='only_me'`,'Applying default changed another owner');run(sql);
});
test('handle search returns only handles and opaque avatar addresses',()=>{
 const f=fixture();let sql=f.sql+`update public.profiles set avatar_media_id='${randomUUID()}' where id='${f.owner}';`+actor(f.follower);
 sql+=check(`not exists(select 1 from public.profiles where id='${f.owner}')`,'Profile table opened')+check(`(select count(*)from public.search_social_people('SOCIAL_${f.tag}_0'))=1`,'Case insensitive exact lookup failed')+check(`(select count(*)from public.search_social_people('social_${f.tag}'))=4`,'Prefix search missing')+check(`(select avatar_url from public.search_social_people('social_${f.tag}_0')) not like '%${f.owner}%'`,'Avatar address exposes owner id');run(sql);
});
test('a follower cannot change or delete another owner shared meal or media',()=>{
 const f=fixture(),media=randomUUID();let sql=f.sql+`insert into public.post_media(id,post_id,storage_path,kind)values('${media}','${f.posts.followers}','${f.owner}/${f.posts.followers}/fixture.jpg','photo');update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where media_id in(select id from public.post_media where storage_path='${f.owner}/${f.posts.followers}/fixture.jpg');`+actor(f.follower);
 sql+=`update public.posts set caption='Forbidden change' where id='${f.posts.followers}';delete from public.post_media where id='${media}';delete from public.posts where id='${f.posts.followers}';reset role;`+check(`(select caption from public.posts where id='${f.posts.followers}')='followers'`,'Follower changed or deleted meal')+check(`exists(select 1 from public.post_media where id='${media}')`,'Follower deleted media');run(sql);
});

test('soft deletion and removing a follower end card access without opening base tables',()=>{
 const f=fixture();let sql=f.sql+actor(f.owner)+`delete from public.follows where follower_id='${f.follower}' and followee_id='${f.owner}';reset role;`+actor(f.follower)+check(`not exists(select 1 from public.read_social_cards('${f.posts.followers}'))`,'Unfollow did not end access');
 sql+=`reset role;update public.posts set deleted_at=now() where id='${f.posts.everyone}';`+actor(f.owner)+check(`not exists(select 1 from public.read_social_cards('${f.posts.everyone}'))`,'Deleted owner card exposed');
 sql+='reset role;'+actor(f.stranger)+check(`not exists(select 1 from public.read_social_cards('${f.posts.everyone}'))`,'Deleted public card exposed');run(sql);
});
test('view tabs have no persisted switch or access gate',()=>{
 const f=fixture();let sql=f.sql+check(`not exists(select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='show_social')`,'Retired view setting retained');
 sql+=actor(f.follower)+check(`(select count(*)from public.read_social_cards())=2`,'Following access needs a view preference')+check(`(select count(*)from public.read_social_cards('${f.posts.followers}'))=1`,'Direct authorized meal needs view preference');run(sql);
});
test('NULL assertions fail rather than silently accepting a missing row',()=>{
 assert.throws(()=>run(check('null::boolean','NULL assertion regression')),/NULL assertion regression/);
});
test('follow RPC actions reject the wrong participant and cover request, approval, decline, cancel, removal and unfollow',()=>{
 const f=fixture(),ownerHandle='social_'+f.tag+'_0',strangerHandle='social_'+f.tag+'_3';let sql=f.sql;
 sql+=actor(f.pending)+check(`public.act_social_follow('${ownerHandle}','approve')=false`,'Requester approved itself');
 sql+='reset role;'+actor(f.stranger)+check(`public.request_social_follow('${ownerHandle}')='pending'`,'Request RPC failed');
 sql+='reset role;'+actor(f.owner)+check(`public.act_social_follow('${strangerHandle}','cancel')=false`,'Wrong side cancelled request')+check(`public.act_social_follow('${strangerHandle}','decline')`,'Decline failed');
 sql+='reset role;'+actor(f.stranger)+check(`public.request_social_follow('${ownerHandle}')='pending'`,'Request after decline failed')+check(`public.act_social_follow('${ownerHandle}','cancel')`,'Cancel failed')+check(`public.request_social_follow('${ownerHandle}')='pending'`,'Request after cancellation failed');
 sql+='reset role;'+actor(f.owner)+check(`public.act_social_follow('${strangerHandle}','approve')`,'Approve failed')+check(`public.act_social_follow('${strangerHandle}','remove')`,'Remove failed');
 sql+='reset role;'+actor(f.stranger)+check(`public.request_social_follow('${ownerHandle}')='pending'`,'Request after removal failed');
 sql+='reset role;'+actor(f.owner)+check(`public.act_social_follow('${strangerHandle}','approve')`,'Second approve failed');
 sql+='reset role;'+actor(f.stranger)+check(`public.act_social_follow('${ownerHandle}','unfollow')`,'Unfollow failed')+check(`not exists(select 1 from public.read_social_cards('${f.posts.followers}'))`,'Unfollow retained follower access');run(sql);
});
test('the unused account id lookup is gone, and connections keep their direction',()=>{
 const f=fixture();run(f.sql+check(`to_regprocedure('public.social_profiles(uuid[])') is null`,'Account id lookup retained')+actor(f.follower)+check(`(select count(*)from public.social_connections()where direction='outgoing' and status='accepted')=1`,'Connection direction wrong'));
});
test('exact-case handle wins and ambiguous nonexact lookup is not found for all follow functions',()=>{
 const f=fixture(),twin=randomUUID();let sql=f.sql+`update public.profiles set handle='Ray' where id='${f.owner}';insert into auth.users(id)values('${twin}');insert into public.profiles(id,handle)values('${twin}','ray');`+actor(f.stranger);
 for(const handle of ['Ray','ray'])sql+=check(`public.request_social_follow('${handle}')='pending'`,'Exact request failed');
 sql+=check(`public.act_social_follow('RAY','cancel')=false`,'Ambiguous action picked a person');
 sql+=`do $$begin begin perform public.request_social_follow('RAY');raise exception 'Ambiguous request selected';exception when no_data_found then null;end;end$$;`;
 sql+='reset role;'+check(`(select count(*)from public.follows where follower_id='${f.stranger}' and followee_id in('${f.owner}','${twin}'))=2`,'Requests went to the wrong accounts');
 sql+=actor(f.stranger)+check(`public.act_social_follow('Ray','cancel')`,'Exact cancel failed');
 sql+='reset role;'+check(`not exists(select 1 from public.follows where follower_id='${f.stranger}' and followee_id='${f.owner}')`,'Wrong follow removed')+check(`exists(select 1 from public.follows where follower_id='${f.stranger}' and followee_id='${twin}')`,'Twin follow removed');
 run(sql);
});
test('changing the default preserves in-flight progress and analysis markers',()=>{
 const f=fixture();let sql=f.sql+`update public.posts set status='processing',pending_items='[{"name":"Private progress"}]'::jsonb,analysis_initialized_at='2026-11-22T08:00Z' where id='${f.posts.followers}';`+actor(f.owner)+`select public.apply_my_meal_visibility('everyone');`;
 sql+=check(`(select status='processing' and pending_items='[{"name":"Private progress"}]'::jsonb and analysis_initialized_at='2026-11-22T08:00Z' from public.posts where id='${f.posts.followers}')`,'Visibility update changed analysis state');run(sql);
});
test('projection keeps unfinished meals, drops superseded items, and invalid secrets fail visibly',()=>{
 const f=fixture(),old=randomUUID(),current=randomUUID(),photo=randomUUID();let sql=f.sql+`update public.posts set status='processing' where id='${f.posts.everyone}';insert into public.post_items(id,post_id,name,source,superseded_at)values('${old}','${f.posts.followers}','Old','model',now()),('${current}','${f.posts.followers}','Current','model',null);`;
 sql+=actor(f.follower)+check(`exists(select 1 from public.read_social_cards('${f.posts.everyone}'))`,'Processing meal missing')+check(`(select jsonb_array_length(card->'items')=1 and card->'items'->0->>'id'='${current}' from public.read_social_cards('${f.posts.followers}')card)`,'Superseded item exposed');
 sql+=`reset role;update public.posts set status='needs_input' where id='${f.posts.everyone}';`+actor(f.follower)+check(`exists(select 1 from public.read_social_cards('${f.posts.everyone}'))`,'Meal with a question missing');
 sql+=`reset role;insert into public.post_media(id,post_id,storage_path,kind,photo_secret)values('${photo}','${f.posts.followers}','${f.owner}/${f.posts.followers}/0.jpg','photo','bad');update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where media_id in(select id from public.post_media where storage_path='${f.owner}/${f.posts.followers}/0.jpg');`+actor(f.follower)+`do $$begin begin perform * from public.read_social_cards('${f.posts.followers}');raise exception 'Malformed photo capability accepted';exception when invalid_parameter_value then if sqlerrm<>'Shared photo address unavailable' then raise;end if;end;end$$;`;run(sql);
});
test('social cursor pages use the eaten/id tuple without duplicates and reject invalid page inputs',()=>{
 const f=fixture();let sql=f.sql+`update public.posts set eaten_at='2026-11-22T08:00Z' where user_id='${f.owner}';`+actor(f.follower);
 const ordered=[f.posts.followers,f.posts.everyone].sort().reverse();
 sql+=check(`(select card->>'id' from public.read_social_cards(null,null,null,1)card)='${ordered[0]}'`,'Wrong first social page')+check(`(select card->>'id' from public.read_social_cards(null,'2026-11-22T08:00Z','${ordered[0]}',1)card)='${ordered[1]}'`,'Cursor skips or repeats rows')+check(`not exists(select 1 from public.read_social_cards(null,'2026-11-22T08:00Z','${ordered[1]}',1))`,'Cursor tail repeats');
 for(const args of ['null,null,null,0','null,null,null,51',`null,'2026-11-22T08:00Z',null,20`,`null,null,'${ordered[0]}',20`])sql+=`do $$begin begin perform * from public.read_social_cards(${args});raise exception 'Invalid page accepted';exception when invalid_parameter_value then null;end;end$$;`;run(sql);
});
test('the social list selection uses its author index on a six-thousand-meal disposable fixture',()=>{
 const f=fixture();let sql=f.sql;
 sql+=`insert into auth.users(id)select md5('${f.tag}-person-'||n)::uuid from generate_series(1,200)n;insert into public.profiles(id,handle)select md5('${f.tag}-person-'||n)::uuid,'plan_${f.tag}_'||n from generate_series(1,200)n;insert into public.posts(id,user_id,caption,status,visibility,eaten_at)select md5('${f.tag}-meal-'||n)::uuid,md5('${f.tag}-person-'||((n-1)/30+1))::uuid,'Index fixture','ready',case when n%3=0 then 'only_me' else 'followers' end,'2026-11-22T08:00Z'::timestamptz+n*interval '1 second' from generate_series(1,6000)n;insert into public.follows(follower_id,followee_id,status)select '${f.follower}',md5('${f.tag}-person-'||n)::uuid,'accepted' from generate_series(1,2)n;analyze public.posts;analyze public.follows;select set_config('request.jwt.claims','{"sub":"${f.follower}","role":"authenticated"}',true);`;
 // This plan guard targets the owned PostgreSQL17 clone and these analyzed fixture statistics; it is not a cross-version optimizer contract.
 // EXPLAIN the exact list candidate SELECT under its definer owner's privileges.
 // The outer function scan cannot expose its internal plan without server logging.
 sql+=`explain(analyze,buffers,format json)select meal.id,meal.eaten_at from public.follows f join public.posts meal on meal.user_id=f.followee_id where f.follower_id=auth.uid() and f.status='accepted' and meal.status='ready' and meal.deleted_at is null and meal.visibility in('followers','everyone') and public.can_view_post(meal.id) order by meal.eaten_at desc,meal.id desc limit20;`;
 sql=sql.replace('limit20','limit 20');const output=run(sql),plan=JSON.parse(output.slice(output.indexOf('[\n')));
 assert.ok(JSON.stringify(plan).includes('posts_social_author'),'Author partial index is used without disabling sequential scans');
 if(process.env.MFA_SQL_EXPLAIN_OUT)requireWritePlan(process.env.MFA_SQL_EXPLAIN_OUT,plan);
});

test('internal handle resolver cannot be called as a profile-id oracle',()=>{
 const f=fixture();let sql=f.sql+actor(f.stranger);
 sql+=`do $$begin begin perform public.resolve_social_handle('social_${f.tag}_0');raise exception 'Resolver exposed';exception when insufficient_privilege then null;end;end$$;`;run(sql);
});

test('search ranking, literal wildcards, result cap, validation and per-person30/min refusal',()=>{
 const f=fixture(),handles=['R','Ray','ray','Raymond','spray','literal%needle','literal_needle','literal\\needle',...Array.from({length:25},(_,i)=>'capped_'+i)];
 let sql=f.sql;
 for(const handle of handles){const id=randomUUID();sql+=`insert into auth.users(id)values('${id}');insert into public.profiles(id,handle)values('${id}','${handle}');`;}
 sql+=actor(f.stranger)+check(`(select handle from public.search_social_people('R')limit 1)='R'`,'One-character exact must rank first')+check(`(select handle from public.search_social_people('r')limit 1)='R'`,'One-character case-insensitive exact must rank first')+check(`(select count(*)from public.search_social_people('ay'))=4`,'Case insensitive substring missing')+check(`(select array_agg(handle order by n)from public.search_social_people('Ray')with ordinality as ranked(handle,avatar_url,n))=array['Ray','ray','Raymond','spray']`,'Ranking wrong')+check(`(select handle from public.search_social_people('RAY')limit 1)='Ray'`,'Case-insensitive exact must precede prefix')+check(`(select count(*)from public.search_social_people('capped'))=20`,'Search cap wrong');
 for(const query of ['literal%','literal_','literal\\'])sql+=check(`(select count(*)from public.search_social_people('${query}'))=1`,'Wildcard not literal');
 sql+=`do $$begin begin perform * from public.search_social_people('');raise exception 'Blank query allowed';exception when invalid_parameter_value then null;end;end$$;`;
 sql+='reset role;'+actor(f.pending)+`do $$begin for n in 1..30 loop perform * from public.search_social_people('Ray');end loop;begin perform * from public.search_social_people('Ray');raise exception 'Search31 allowed';exception when sqlstate 'PT429' then null;end;end$$;`;
 sql+=`reset role;set local role authenticated;select set_config('request.jwt.claims','{}',true);`+check(`not exists(select 1 from public.search_social_people('Ray'))`,'Signed-out search exposed');
 sql+='reset role;'+check(`to_regprocedure('public.find_social_person(text)') is null`,'Old exact lookup retained');run(sql);
});
test('public profiles and counts exclude private fields; lists restrict viewer and omit pending',()=>{
 const f=fixture();const avatar=randomUUID(),avatarSecret='a'.repeat(32);let sql=f.sql+`update public.profiles set avatar_media_id='${avatar}',avatar_secret='${avatarSecret}' where id='${f.owner}';`;
 for(const [viewer,allowed]of[[f.owner,true],[f.follower,true],[f.pending,false],[f.stranger,false]]){
  sql+=actor(viewer)+check(`(select count(*)from public.social_lists('social_${f.tag}_0'))=${allowed?1:0}`,'Wrong list permission')+check(`not exists(select 1 from public.social_lists('social_${f.tag}_0')where handle='social_${f.tag}_2')`,'Pending listed');sql+='reset role;';
 }
 sql+=actor(f.stranger)+check(`(select avatar_url='/a/${avatar}_${avatarSecret}.webp' from public.social_person('social_${f.tag}_0'))`,'Stranger avatar unavailable')+check(`(select followers=1 and following=0 from public.social_counts('social_${f.tag}_0'))`,'Pending changed count');
 sql+='reset role;'+actor(f.owner)+`select public.act_social_follow('social_${f.tag}_2','approve');reset role;`+actor(f.stranger)+check(`(select followers=2 from public.social_counts('social_${f.tag}_0'))`,'Accepted follower count unchanged')+check(`(select following=1 from public.social_counts('social_${f.tag}_2'))`,'Accepted following count unchanged');
 sql+=`reset role;set local role authenticated;select set_config('request.jwt.claims','{}',true);`+check(`not exists(select 1 from public.social_counts('social_${f.tag}_0'))`,'Anonymous counts exposed')+check(`not exists(select 1 from public.social_lists('social_${f.tag}_0'))`,'Anonymous lists exposed');run(sql);
});

test('earlier-meal audience leaves the new-meal default unchanged',()=>{
 const f=fixture();let sql=f.sql+actor(f.owner)+`update public.profiles set default_visibility='followers' where id='${f.owner}';select public.apply_my_meal_visibility('everyone');`;
 sql+=check(`(select default_visibility='followers' from public.profiles where id='${f.owner}')`,'Earlier-meal apply changed the new-meal default');run(sql);
});
test('the Meals number counts the meals the viewer may open',()=>{
 const f=fixture(),processing=randomUUID(),deleted=randomUUID();let sql=f.sql+`insert into public.posts(id,user_id,visibility,status,deleted_at)values('${processing}','${f.owner}','everyone','processing',null),('${deleted}','${f.owner}','everyone','ready',now());`;
 for(const [viewer,meals] of[[f.owner,4],[f.follower,3],[f.pending,2],[f.stranger,2]])sql+=actor(viewer)+check(`(select meals=${meals} from public.social_counts('social_${f.tag}_0'))`,'Meal count differs or includes private/deleted')+'reset role;';
 // The count states can_view_post's rule itself, for speed. Both must agree, also while a photo is held.
 const viewers=[[f.follower,3,3],[f.pending,2,2],[f.stranger,2,2]],held=`update public.post_photo_screens set verdict='unknown',released=false,source_sha256=repeat('a',64),decided_at=null where post_id='${f.posts.everyone}';`;
 sql+=`insert into public.post_media(post_id,storage_path,kind,position)select '${f.posts.everyone}','${f.owner}/${f.posts.everyone}/9.jpg','photo',9 where not exists(select 1 from public.post_media where post_id='${f.posts.everyone}');`+held;
 for(const [viewer,,meals] of viewers)sql+=actor(viewer)+check(`(select meals=${meals} from public.social_counts('social_${f.tag}_0'))`,'Meal with a held photo not counted')
  +check(`(select meals from public.social_counts('social_${f.tag}_0'))=(${[...Object.values(f.posts),processing].map(id=>`public.can_view_post('${id}')::int`).join('+')})`,'Count and can_view_post disagree')+'reset role;';
 run(sql);
});
test('shared-name provenance includes only source_ref and resolution name/displayName',()=>{
 const f=fixture(),id=randomUUID();let sql=f.sql+`insert into public.post_items(id,post_id,name,source)values('${id}','${f.posts.followers}','Mystery cocktail (unknown cocktail)','model');insert into public.item_nutrition(post_item_id,source_ref,resolution)values('${id}','unavailable:unknown_cocktail:Mystery cocktail','{"name":"Mystery cocktail (unknown cocktail)","displayName":{"key":"unknownCocktail","name":"Mystery cocktail"},"source":"copied","matcherVersion":"fdc-reference-v9","reference":"1","private":"omit"}'::jsonb);`+actor(f.follower);
 sql+=check(`(select card->'items'->0->>'source_ref'='unavailable:unknown_cocktail:Mystery cocktail' and card->'items'->0->'resolution'='{"name":"Mystery cocktail (unknown cocktail)","displayName":{"key":"unknownCocktail","name":"Mystery cocktail"}}'::jsonb from public.read_social_cards('${f.posts.followers}')card)`,'Provenance missing or private resolution leaked');run(sql);
});

test('profile by handle shares counts and follow states without exposing ids, including one-character handles',()=>{
 const f=fixture();let sql=f.sql+`update public.profiles set handle='Z' where id='${f.owner}';`;
 for(const [viewer,state,meals]of[[f.owner,'self',3],[f.follower,'accepted',2],[f.pending,'pending',1],[f.stranger,null,1]]){
  sql+=actor(viewer)+check(`(select handle='Z' and meals=${meals} and followers=1 and following=0 and follow_state is not distinct from ${state?"'"+state+"'":'null'} from public.social_person('Z'))`,'Public person state differs');
  sql+=check(`(select array_agg(key order by key)from public.social_person('Z')p cross join lateral jsonb_object_keys(to_jsonb(p))key)=array['avatar_url','display_name','example','follow_back','follow_state','followers','following','follows_you','handle','meals']::text[]`,'Private person fields exposed')+'reset role;';
 }
 sql+=actor(f.stranger)+check(`not exists(select 1 from public.social_person('missing_fixture'))`,'Unknown person differs');run(sql);
});
test('author filter applies before pagination and never lists an unfollowed Everyone meal',()=>{
 const f=fixture();let sql=f.sql+`insert into public.follows(follower_id,followee_id,status)values('${f.follower}','${f.stranger}','accepted');insert into public.posts(user_id,visibility,status,eaten_at)select '${f.stranger}','everyone','ready',now()+n*interval '1 minute' from generate_series(1,25)n;`+actor(f.follower);
 sql+=check(`(select count(*)from public.read_social_cards(null,null,null,2,'social_${f.tag}_0'))=2`,'Author filtered after pagination')+check(`not exists(select 1 from public.read_social_cards(null,null,null,2,'social_${f.tag}_0')card where card->>'handle'<>'social_${f.tag}_0')`,'Wrong author in grid');
 sql+='reset role;'+actor(f.pending)+check(`not exists(select 1 from public.read_social_cards(null,null,null,20,'social_${f.tag}_0'))`,'Unapproved author grid exposed Everyone');run(sql);
});

test('capture audience is visible from the first committed publication in another session and replay cannot widen it',()=>{
 const owner=randomUUID(),id=randomUUID(),other=randomUUID();
 const raw=body=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input:body,encoding:'utf8',timeout:15000}).trim();
 const reserve=(meal,audience)=>`select public.reserve_post_upload_with_audience('${meal}','${owner}','Camera audience',now(),'[{"position":0,"width":10,"height":10}]',null,'{}',false,'UTC',${audience===null?'null':"'"+audience+"'"});`;
 try{
  raw(`begin;set local statement_timeout='10s';insert into auth.users(id)values('${owner}');insert into public.profiles(id,handle,default_visibility)values('${owner}','camera_${owner.slice(0,8)}','everyone');${reserve(id,'only_me')}insert into storage.objects(bucket_id,name,metadata)values('media','${owner}/${id}/0.jpg','{"size":1}'),('media','${owner}/${id}/0.feed.jpg','{"size":1}');select public.publish_uploaded_post('${id}','${owner}');commit;`);
  // Separate psql connection, immediately after publication commit: no PATCH or worker ran.
  assert.equal(raw(`begin read only;set local statement_timeout='10s';select visibility from public.posts where id='${id}';rollback;`),'only_me');
  raw(`begin;set local statement_timeout='10s';${reserve(id,'everyone')}select public.publish_uploaded_post('${id}','${owner}');commit;`);
  assert.equal(raw(`select visibility from public.posts where id='${id}';`),'only_me');
  raw(`begin;set local statement_timeout='10s';${reserve(other,null)}insert into storage.objects(bucket_id,name,metadata)values('media','${owner}/${other}/0.jpg','{"size":1}'),('media','${owner}/${other}/0.feed.jpg','{"size":1}');select public.publish_uploaded_post('${other}','${owner}');commit;`);
  assert.equal(raw(`select visibility from public.posts where id='${other}';`),'everyone');
  assert.throws(()=>raw(`begin;${reserve(randomUUID(),'private')}commit;`),/Invalid meal visibility/);
  assert.equal(raw(`select has_function_privilege('authenticated','public.reserve_post_upload_with_audience(uuid,uuid,text,timestamptz,jsonb,jsonb,integer[],boolean,text,text)','EXECUTE');`),'f');
 }finally{
  raw(`begin;set local statement_timeout='10s';delete from storage.objects where bucket_id='media' and name like '${owner}/%';delete from auth.users where id='${owner}';commit;`);
 }
});

test('direct social RPC redacts private nutrition references for followers',()=>{
 const f=fixture(),id=randomUUID();let sql=f.sql+`insert into public.post_items(id,post_id,name,source)values('${id}','${f.posts.followers}','Packaged food','model');insert into public.item_nutrition(post_item_id,source_ref)values('${id}','barcode-own:private-fixture-code');`+actor(f.follower);
 sql+=check(`(select card->'items'->0->'source_ref'='null'::jsonb from public.read_social_cards('${f.posts.followers}')card)`,'Private nutrition ref escaped direct RPC');run(sql);
});

test('profile pages expose public meals and preserve accepted-follower visibility across pages',()=>{
 const f=fixture(),handle='social_'+f.tag+'_0',older=randomUUID(),held=randomUUID(),deleted=randomUUID(),processing=randomUUID();
 const page=(limit=21,before='null',id='null')=>`public.read_profile_cards('${handle}',${before},${id},${limit})`;
 const ids=source=>`(select array_agg(card->>'id' order by card->>'id') from ${source} card)`;
 const expected=(...values)=>`array[${values.sort().map(value=>"'"+value+"'").join(',')}]::text[]`;
 let sql=f.sql+`update public.posts set eaten_at='2026-01-02T00:00:00Z' where id='${f.posts.everyone}';
 insert into public.posts(id,user_id,visibility,status,eaten_at,deleted_at) values
 ('${older}','${f.owner}','everyone','ready','2026-01-01T00:00:00Z',null),
 ('${held}','${f.owner}','everyone','ready','2026-01-03T00:00:00Z',null),
 ('${deleted}','${f.owner}','everyone','ready','2026-01-04T00:00:00Z',now()),
 ('${processing}','${f.owner}','everyone','processing','2026-01-05T00:00:00Z',null);
 insert into public.post_media(post_id,storage_path,kind) values
 ('${f.posts.everyone}','${f.owner}/${f.posts.everyone}/public.jpg','photo'),
 ('${held}','${f.owner}/${held}/held.jpg','photo');
 update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where post_id='${f.posts.everyone}';
 update public.posts set deleted_at=now() where id='${held}';`;
 for(const admission of [actor(f.stranger),actor(f.pending),"set local role anon;select set_config('request.jwt.claims','{}',true);"]){
  sql+=admission+check(`${ids(page())}=${expected(f.posts.everyone,older,processing)}`,'Outside profile contents differ');
  sql+=check(`${ids(page(1))}=${expected(processing)}`,'Newest visible page differs');
  sql+=check(`${ids(page(1,"'2026-01-02T00:00:00Z'","'"+f.posts.everyone+"'"))}=${expected(older)}`,'Cursor page did not preserve public scope');
  sql+=check(`(select card->'photos'->0->>'url' from ${page()} card where card->>'id'='${f.posts.everyone}') like '/p/%.webp'`,'Public photo address missing')+'reset role;';
 }
 sql+=actor(f.follower)+check(`${ids(page())}=${expected(f.posts.everyone,f.posts.followers,older,processing)}`,'Accepted profile did not preserve follower-only access')+'reset role;';
 sql+="set local role anon;select set_config('request.jwt.claims','{}',true);";
 sql+=check(`(select follow_state is null and meals=3 from public.read_public_profile_person('${handle}'))`,'Signed-out header exposed private state or counts');
 sql+=check("not exists(select 1 from public.read_public_profile_person('missing_fixture'))",'Unknown handle resolved');
 run(sql);
});

test('public profile cards preserve the public projector’s exclusion of disabled official examples',()=>{
 const f=fixture(),handle='social_'+f.tag+'_0';
 run(f.sql+
  `insert into public.official_example_accounts(user_id,enabled) values('${f.owner}',false);
   insert into public.official_example_meals(post_id,user_id) values('${f.posts.everyone}','${f.owner}');
   set local role anon;select set_config('request.jwt.claims','{}',true);`+
  check(`not exists(select 1 from public.read_profile_cards('${handle}'))`,'Disabled public example leaked through profile'));
});

test('follower photo addresses follow media identity through reorder and removal',()=>{
 const f=fixture(),post=f.posts.followers;
 const photos=[randomUUID(),randomUUID(),randomUUID()];
 const addresses=photos.map(id=>'/api/social/photo/'+id+'_v2_1080.webp');
 const cardURLs=(expected)=>check(
  `(select array(select value->>'url' from jsonb_array_elements(card->'photos') as photo(value))
    from public.read_social_cards('${post}') card)=array[${expected.map(url=>"'"+url+"'").join(',')}]::text[]`,
  'Follower photo addresses differ',
 );
 let sql=f.sql+`insert into public.post_media(id,post_id,storage_path,kind,position) values
 ${photos.map((id,index)=>`('${id}','${post}','${f.owner}/${post}/${id}.jpg','photo',${index})`).join(',')};
 update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now()
 where post_id='${post}';`;
 sql+=actor(f.follower)+cardURLs(addresses);
 sql+=check(`public.meal_share_details('${post}')->>'photo_url' is null`,'Follower received the owner preview');
 sql+='reset role;'+actor(f.owner)+check(
  `public.meal_share_details('${post}')->>'photo_url'='${addresses[0]}'`,
  'Owner share preview did not use the versioned identity',
 );
 sql+=`reset role;
 update public.post_media set position=3 where id='${photos[0]}';`
  +actor(f.follower)+cardURLs([addresses[1],addresses[2],addresses[0]]);
 sql+=`reset role;
 delete from public.post_media where id='${photos[1]}';`
  +actor(f.follower)+cardURLs([addresses[2],addresses[0]]);
 run(sql);
});
test('every definer function searches temporary tables last',()=>{
 run(check(`not exists(select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef and not exists(select 1 from unnest(coalesce(p.proconfig,'{}')) c where c~'^search_path=.*pg_temp"?$' or c in('search_path=','search_path=""')))`,'Definer function without pg_temp last'));
});
