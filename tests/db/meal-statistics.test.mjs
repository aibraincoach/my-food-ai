import test from 'node:test';
import {actor, anon, check, fixture, run} from './sharing-helpers.mjs';

test('served meals are counted once per impression and statistics are readable only by the owner', () => {
  const {owner, follower, posts, sql} = fixture();
  const id=posts.everyone;
  run(sql+
    'set local role service_role;' +
    `select public.record_meal_statistics(array['${id}'::uuid], '${follower}', true, false);
     select public.record_meal_statistics(array['${id}'::uuid,'${id}'::uuid], '${follower}', true, false);
     select public.record_meal_statistics(array['${id}'::uuid], '${owner}', true, true);
     select public.record_meal_statistics(array['${id}'::uuid], null, false, true);
     select public.record_meal_statistics(array['${id}'::uuid], null, true, false);` +
    'reset role;' + actor(owner) +
    check(`(select views=3 and link_opens=1 from public.read_meal_statistics('${id}',false))`,'Meal statistics missed an impression or counted the owner') +
    check(`(select views=3 and link_opens=1 from public.read_meal_statistics(null,true))`,'Owner weekly statistics did not include the meal') +
    check(`(select count(*)=1 from public.meal_daily_statistics where post_id='${id}')`,'Daily key did not combine events') +
    'reset role;' + actor(follower) +
    check(`not exists(select 1 from public.read_meal_statistics('${id}',false))`,'Follower read another account’s statistics') +
    check(`not exists(select 1 from public.meal_daily_statistics where post_id='${id}')`,'Follower selected another account’s daily counters') +
    check(`not has_function_privilege(current_user,'public.record_meal_statistics(uuid[],uuid,boolean,boolean)','execute')`,'Visitor can submit fabricated statistics') +
    'reset role;' + anon +
    check(`not has_function_privilege(current_user,'public.read_meal_statistics(uuid,boolean)','execute')`,'Signed-out visitor could read statistics'));
});

test('weekly engagement counts real likes, comments and new follow acceptances', () => {
  const {owner, follower, posts, sql} = fixture();
  run(sql+
    `update public.follows set status='pending' where follower_id='${follower}' and followee_id='${owner}';
     update public.follows set status='accepted' where follower_id='${follower}' and followee_id='${owner}';
     insert into public.post_likes(post_id,user_id) values('${posts.everyone}','${follower}');
     insert into public.post_replies(post_id,user_id,body) values('${posts.everyone}','${follower}','Fixture reply');
     insert into public.post_replies(post_id,user_id,body) values('${posts.everyone}','${owner}','Owner self reply');`+
    actor(owner)+
    check(`(select likes=1 and comments=1 and new_followers=1 from public.read_meal_statistics(null,true))`,'Weekly engagement missed a new acceptance')+
    check(`(select likes=1 and comments=1 and new_followers=0 from public.read_meal_statistics('${posts.everyone}',false))`,'Profile followers appeared in meal statistics'));
});
