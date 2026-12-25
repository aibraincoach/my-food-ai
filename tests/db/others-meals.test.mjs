// #1973, #1974: every function that shows somebody a meal, a count, a like or a reply of another person, asked
// about a meal they may not see. A new function that touches meals fails the first test until it is listed here.
// Run against the owned disposable migrated stack with npm run test:db.
import test from 'node:test';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {randomUUID} from 'node:crypto';
const connection=()=>{const value=process.env.TEST_SQL_DATABASE_URL;assert.ok(value,'Disposable TEST_SQL_DATABASE_URL required');assert.equal(process.env.MFA_TEST_DISPOSABLE,'1','Disposable test stack marker required');assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(value).hostname),'Only the owned loopback disposable database');return value;};
const run=body=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','--dbname',connection(),'-v','ON_ERROR_STOP=1'],{input:"begin;set local statement_timeout='20s';\n"+body+'\nrollback;',encoding:'utf8',timeout:30000});
// They act on or return only the caller's own meals.
// #1597: service-role wait/totals helpers (not meal visibility); documented beside the others-meals audit.
const WAIT_ADMIN_SERVICE=['meal_wait_stats','admin_feedback_totals'];
const OWN=['ack_meal_group_auto_join','answer_meal_group_question','apply_my_meal_visibility','cancel_copy_operation','copy_owned_post','copy_owned_saved_meal','day_meal_group_suggestion','delete_post','dismiss_meal_group_suggestion','group_meals','join_meal_group','list_deleted_posts','map_my_places','meal_group_share_details','meal_venue','move_area_meals_to_venue','owner_meal_link_status','owner_remove_post_data','profile_meal_group_count_reduction','publish_copy_operation','read_meal_group_notifications','read_meal_statistics','record_meal_report','remove_meal_from_group','restore_post','save_revision_feedback','set_meal_visibility','set_post_show_on_map','shift_meal_eaten_at','split_meal_group','suggest_meal_group','unlink_meal_venue','unmark_not_eaten',
 // Likes and replies other people left on the caller's meals; taking back one's own reply.
 'read_meal_activity','delete_meal_reply',
 // The caller's own photos that others don't see (#2019).
 'own_refused_photos'];
const id=randomUUID(),member=randomUUID(),owner=randomUUID(),follower=randomUUID(),stranger=randomUUID(),neighbour=randomUUID(),near=randomUUID(),media=randomUUID(),group=randomUUID(),handle='others_'+owner.slice(0,8),code="current_setting('test.code')";
const has=(call,text=id)=>`exists(select 1 from ${call} r where r::text like '%${text}%')`;
const refused=call=>`(select public.others_meals_try($q$${call}$q$))`;
const ALL=['follower','stranger','visitor'],JOINED=['follower','stranger'];
/** Function name: who may ask, and whether the answer gives the meal away. */
const OTHERS={
 can_view_post:[JOINED,`public.can_view_post('${id}')`],
 read_meal_engagement:[ALL,has(`public.read_meal_engagement(array['${id}']::uuid[])`)],
 read_public_meals:[ALL,has(`public.read_public_meals(array['${id}']::uuid[])`)],
 read_profile_cards:[ALL,has(`public.read_profile_cards('${handle}',null,null,20)`)],
 read_social_cards:[JOINED,has(`public.read_social_cards('${id}',null,null,1)`)],
 read_social_cards_for_posts:[JOINED,has(`public.read_social_cards_for_posts(array['${id}']::uuid[])`)],
 resolve_meal_share:[ALL,`public.resolve_meal_share(${code}) is not null`],
 resolve_public_meal_share:[ALL,`public.resolve_public_meal_share(${code}) is not null`],
 meal_share_details:[JOINED,`public.meal_share_details('${id}') is not null`],
 public_meal_ids:[ALL,has(`public.public_meal_ids(null,null,12,null)`)],
 public_meal_group_links:[ALL,`public.public_meal_group_links(array['${member}']::uuid[])::text like '%${id}%'`],
 discover_meal_ids:[ALL,has(`public.discover_meal_ids(null,null,12)`)],
 discover_people:[['stranger','visitor'],has(`public.discover_people(null,null,12)`)],
 map_public_areas:[ALL,has(`public.map_public_areas(35,139,36,140)`)],
 public_follow_suggestions:[['stranger'],has(`public.public_follow_suggestions(${code})`,media)],
 social_counts:[JOINED,`(select meals>1 from public.social_counts('${handle}'))`],
 follow_news:[JOINED,`(select meals>1 from public.follow_news() where handle='${handle}' and kind='asked')`],
 read_public_profile_person:[ALL,`(select meals>1 from public.read_public_profile_person('${handle}'))`],
 read_meal_replies:[JOINED,refused(`select * from public.read_meal_replies('${id}',null,null,30)`)],
 read_meal_reply_media_ids:[JOINED,refused(`select * from public.read_meal_reply_media_ids('${id}')`)],
 set_meal_like:[JOINED,refused(`select public.set_meal_like('${id}',true)`)],
 add_meal_reply:[JOINED,refused(`select public.add_meal_reply('${id}','Hello')`)],
};
test('meal_wait_stats and admin_feedback_totals are service-role wait admin helpers (#1597 D5)',{skip:!process.env.TEST_SQL_DATABASE_URL},()=>{
 assert.deepEqual(WAIT_ADMIN_SERVICE,['meal_wait_stats','admin_feedback_totals']);
 const grants=run(`select p.proname, array_agg(distinct r.rolname order by r.rolname) from pg_proc p join pg_namespace n on n.oid=p.pronamespace join lateral aclexplode(p.proacl) a on true join pg_roles r on r.oid=a.grantee where a.grantee<>p.proowner and n.nspname='public' and p.proname=any('{meal_wait_stats,admin_feedback_totals}'::text[]) and a.privilege_type='EXECUTE' group by p.proname order by p.proname;`).trim().split('\n').filter(Boolean);
 assert.ok(grants.some(line=>line.startsWith('meal_wait_stats|{service_role}')));
 assert.ok(grants.some(line=>line.startsWith('admin_feedback_totals|{service_role}')));
});
test('every callable function that touches meals is sorted into own meals or other people\'s',()=>{
 const found=run(`select p.proname from pg_proc p where p.pronamespace='public'::regnamespace and p.prosecdef and p.prorettype<>'trigger'::regtype and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute')) and p.prosrc ~ '\\m(posts|post_[a-z_]+|current_post_items|meal_[a-z_]+|item_nutrition|can_view_post|discover_eligible_meals|read_public_meals|read_social_cards)\\M';`).trim().split('\n');
 assert.deepEqual([...new Set(found)].sort(),[...OWN,...Object.keys(OTHERS)].sort());
});
const setup=`create function public.others_meals_try(body text) returns boolean language plpgsql as $f$begin execute body;return true;exception when insufficient_privilege then return false;end$f$;grant execute on function public.others_meals_try(text) to anon,authenticated;
insert into auth.users(id) values ${[owner,follower,stranger,neighbour].map(user=>`('${user}')`).join(',')};
insert into public.profiles(id,handle) values('${owner}','${handle}'),('${follower}','f_${owner.slice(0,8)}'),('${stranger}','s_${owner.slice(0,8)}'),('${neighbour}','n_${owner.slice(0,8)}');
insert into public.follows(follower_id,followee_id,status) values('${follower}','${owner}','accepted'),('${owner}','${follower}','pending'),('${owner}','${stranger}','pending');
insert into public.posts(id,user_id,caption,visibility,status,eaten_at,show_on_map) values('${id}','${owner}','Fixture','everyone','ready',now()+interval '4 minutes',true),('${member}','${owner}','Second','everyone','ready',now()-interval '1 minute',true),('${near}','${neighbour}','Near','everyone','ready',now(),true);
select set_config('test.code',share_code,true) from public.posts where id='${id}';
insert into public.post_locations(post_id,lat,lng) values('${id}',35.6812,139.7671),('${member}',35.6812,139.7671),('${near}',35.6812,139.7671);
insert into public.meal_groups(id,user_id) values('${group}','${owner}');insert into public.meal_group_posts(group_id,post_id,user_id,position) values('${group}','${id}','${owner}',0),('${group}','${member}','${owner}',1);
insert into public.post_media(id,post_id,storage_path,kind,position,photo_secret) values('${media}','${id}','${owner}/${id}/0.jpg','photo',0,repeat('b',32)),(gen_random_uuid(),'${member}','${owner}/${member}/0.jpg','photo',0,repeat('c',32));
update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where post_id in('${id}','${member}');`;
const as=viewer=>viewer==='visitor'?`set local role anon;select set_config('request.jwt.claims','{}',true);`:`set local role authenticated;select set_config('request.jwt.claims','{"sub":"${viewer==='follower'?follower:stranger}","role":"authenticated"}',true);`;
const ask=(expected,message)=>Object.entries(OTHERS).flatMap(([name,[viewers,shown]])=>viewers.map(viewer=>`savepoint one;${as(viewer)}do $$begin if coalesce(${shown},false) is distinct from ${expected} then raise exception '${name} for a ${viewer}: ${message}';end if;end$$;rollback to savepoint one;`)).join('\n');
test('a finished Everyone meal is there in every one of them',()=>{run(setup+ask(true,'finished meal missing'));});
test('so is one whose numbers are still on their way (#2019)',()=>{run(setup+`update public.posts set status='processing' where id='${id}';`+ask(true,'unfinished meal missing'));});
// A held photo takes only itself away (#2019): where a photo is what is shown, the meal waits for it.
const NEEDS_PHOTO=['public_meal_ids','discover_meal_ids','discover_people','public_follow_suggestions'];
test('a held photo is in no answer, and its meal stays where words are enough',()=>{
 const held=`update public.post_photo_screens set verdict='unknown',released=false,decided_at=null where post_id='${id}';`;
 run(setup+held+Object.entries(OTHERS).filter(([name])=>name!=='public_follow_suggestions').flatMap(([name,[viewers,shown]])=>viewers.map(viewer=>`savepoint one;${as(viewer)}do $$begin if coalesce(${shown},false) is distinct from ${!NEEDS_PHOTO.includes(name)} then raise exception '${name} for a ${viewer}: wrong for a held photo';end if;end$$;rollback to savepoint one;`)).join('\n')
  +[`public.read_public_meals(array['${id}']::uuid[])`,`public.read_profile_cards('${handle}',null,null,20)`].map(call=>`do $$begin if ${has(call,media)} then raise exception 'held photo sent';end if;end$$;`).join(''));
});
for(const [state,change] of Object.entries({
 deleted:`update public.posts set deleted_at=now() where id='${id}'`,
 private:`update public.posts set visibility='only_me' where id='${id}'`,
 'taken down':`insert into public.photo_screen_decisions(actor_id,post_id,media_id,generation,source_sha256,action,verdict,inspection_id) values('${owner}','${id}','${media}',gen_random_uuid(),repeat('a',64),'remove','violence',gen_random_uuid())`,
}))test(`a meal that is ${state} is in none of them`,()=>{run(setup+change+';\n'+ask(false,`meal shown while ${state}`));});
