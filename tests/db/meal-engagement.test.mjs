import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {actor, anon, check, fixture, run} from './sharing-helpers.mjs';

const denied = expression => `do $$begin
 begin perform ${expression}; raise exception 'Unexpected permission';
 exception when insufficient_privilege then null;end;
end$$;`;

function mealFixture() {
 const f=fixture(),stranger=randomUUID();
 return {
  ...f,stranger,sql:f.sql+`insert into auth.users(id)values('${stranger}');
   insert into public.profiles(id,handle)values('${stranger}','eng_${stranger.slice(0,8)}');`,
 };
}

test('likes and replies use the live audience rule and refuse direct write bypass',()=>{
 const {owner,follower,stranger,posts,sql}=mealFixture();
 run(sql+actor(stranger)
  +denied(`public.set_meal_like('${posts.followers}',true)`)
  +denied(`public.add_meal_reply('${posts.followers}','no')`)
  +denied(`public.set_meal_like('${posts.only_me}',true)`)
  +denied(`public.add_meal_reply('${posts.only_me}','no')`)
  +denied(`public.set_meal_like('${posts.deleted}',true)`)
  +actor(follower)
  +check(`public.set_meal_like('${posts.followers}',true)`,'Accepted follower cannot like')
  +check(`public.add_meal_reply('${posts.followers}','Visible reply') is not null`,'Accepted follower cannot reply')
  +denied(`(select count(user_id) from public.post_replies where post_id='${posts.followers}')`)
  +check(`(select count(*) from public.read_meal_replies('${posts.followers}',null,null,30))=1`,'Authorized reply projection is missing')
  +`do $$begin
      begin insert into public.post_likes(post_id,user_id)values('${posts.everyone}','${owner}');raise exception 'Raw likes bypass';
      exception when insufficient_privilege then null;end;
    end$$;
    reset role;
    update public.posts set visibility='only_me' where id='${posts.followers}';`
  +actor(follower)
  +check(`not exists(select 1 from public.post_likes where post_id='${posts.followers}')`,'Like leaked after audience changed')
  +check(`not exists(select 1 from public.read_meal_engagement(array['${posts.followers}'::uuid]))`,'Counts leaked after audience changed')
  +denied(`public.read_meal_replies('${posts.followers}',null,null,30)`)
  +denied(`public.set_meal_like('${posts.followers}',true)`)
  +check(`not public.set_meal_like('${posts.followers}',false)`,'Liker cannot unlike after audience changed')
  +actor(owner)
  +check(`(select like_count=0 from public.read_meal_engagement(array['${posts.followers}'::uuid]))`,'Hidden unlike did not remove the like')
  +'reset role;'+anon+denied(`public.set_meal_like('${posts.everyone}',true)`));
});

test('duplicates do not inflate counts and only author or meal owner can delete a reply',()=>{
 const {owner,follower,stranger,posts,sql}=mealFixture(),post=posts.everyone;
 run(sql+actor(follower)
  +`select public.set_meal_like('${post}',true); select public.set_meal_like('${post}',true);
     select set_config('tests.reply_one',public.add_meal_reply('${post}','One')::text,true);
     select set_config('tests.reply_two',public.add_meal_reply('${post}','Two')::text,true);`
  +check(`(select like_count=1 and comment_count=2 and liked_by_me from public.read_meal_engagement(array['${post}'::uuid]))`,'Initial counts do not match')
  +actor(stranger)
  +check(`not public.delete_meal_reply('${post}',current_setting('tests.reply_one')::uuid)`,'Unrelated viewer deleted comment')
  +actor(follower)
  +check(`public.delete_meal_reply('${post}',current_setting('tests.reply_one')::uuid)`,'Writer cannot delete own comment')
  +check(`not public.set_meal_like('${post}',false)`,'Unlike did not report state')
  +check(`(select like_count=0 and comment_count=1 and not liked_by_me from public.read_meal_engagement(array['${post}'::uuid]))`,'Delete/unlike counts did not update')
  +actor(owner)
  +check(`public.delete_meal_reply('${post}',current_setting('tests.reply_two')::uuid)`,'Meal owner cannot delete another user comment')
  +check(`(select comment_count=0 from public.read_meal_engagement(array['${post}'::uuid]))`,'Owner comment deletion did not update count')
  +check(`not exists(select 1 from public.read_meal_activity() where kind='reply' and post_id='${post}')`,'Deleted comments remained in the bell')
  +'reset role;'
  +check(`not exists(select 1 from public.post_replies where post_id='${post}')`,'Deleted comment text remained in the table'));
});

test('a meal owner cannot add their own like but can remove a historical one',()=>{
 const {owner,posts,sql}=mealFixture(),post=posts.everyone;
 run(sql+`insert into public.post_likes(post_id,user_id) values ('${post}','${owner}');`
  +actor(owner)
  +denied(`public.set_meal_like('${post}',true)`)
  +check(`not public.set_meal_like('${post}',false)`,'The owner could not undo a historical like')
  +check(`(select like_count=0 from public.read_meal_engagement(array['${post}'::uuid]))`,'The removed like still counted'));
});

test('bell rows belong only to the meal owner and group likes without self activity',()=>{
 const {owner,follower,stranger,posts,sql}=mealFixture(),post=posts.everyone;
 run(sql+`insert into public.post_likes(post_id,user_id) values ('${post}','${owner}');`
  +actor(owner)+`select public.add_meal_reply('${post}','Owner note');`
  +actor(follower)
  +`select public.set_meal_like('${post}',true);select public.add_meal_reply('${post}','Other comment');`
  +actor(stranger)+`select public.set_meal_like('${post}',true);`
  +check('not exists(select 1 from public.read_meal_activity())','Non-owner bell leaks activity')
  +actor(owner)
  +check('(select count(*) from public.read_meal_activity())=2','Owner bell missing or includes owner activity')
  +check(`(select other_likes from public.read_meal_activity() where kind='like')=1`,'Like group does not count the second actor')
  +check(`(select reply_body from public.read_meal_activity() where kind='reply')='Other comment'`,'Wrong reply in owner bell')
  +`reset role;
    insert into public.post_replies (post_id,user_id,body,created_at)
    select '${post}','${follower}','Archive '||n,now()-(n||' days')::interval
    from generate_series(91,145) n;`
  +actor(owner)
  +check('(select count(*) from public.read_meal_activity())=50','Bell did not cap grouped rows')
  +check(`exists(select 1 from public.read_meal_activity() where reply_body='Archive 138')`,'Bell dropped an older reply within the count limit')
  +check(`not exists(select 1 from public.read_meal_activity() where reply_body='Archive 139')`,'Bell did not prefer newer rows'));
});

test('the signed-out front page still selects and projects public meals after the Discover overload is retired',()=>{
 const {owner,follower,posts,sql}=mealFixture();
 run(sql+`insert into public.post_media(post_id,storage_path,kind)values
    ('${posts.everyone}','${owner}/${posts.everyone}/photo.jpg','photo'),
    ('${posts.followers}','${owner}/${posts.followers}/photo.jpg','photo');
   update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now()
   where post_id in ('${posts.everyone}','${posts.followers}');`
  +check("to_regprocedure('public.public_meal_ids(timestamptz,uuid,integer,uuid[],boolean)') is null",'Legacy Discover overload still exists')
  +actor(follower)+`select public.set_meal_like('${posts.everyone}',true);`
  +'reset role;'+anon
  +check(`exists(select 1 from public.public_meal_ids(null,null,12,null) where id='${posts.everyone}')`,'Signed-out public ranking omitted the public meal')
  +check(`not exists(select 1 from public.public_meal_ids(null,null,12,null) where id='${posts.followers}')`,'Signed-out public ranking exposed a follower meal')
  +check(`exists(
    select 1 from public.read_public_meals(array(
      select id from public.public_meal_ids(null,null,12,null)
    )) as card where card->>'id'='${posts.everyone}'
   )`,'Signed-out ranking result did not survive the public card projection')
  +check(`(select like_count=1 and not liked_by_me from public.read_meal_engagement(array['${posts.everyone}'::uuid]))`,'Signed-out card count or viewer flag was wrong'));
});

test('the guest engagement batch accepts a full profile page and refuses a lookahead',()=>{
 const {owner,posts,sql}=mealFixture(),guest=randomUUID();
 const ids=Array.from({length:20},()=>randomUUID());
 const batch=`array[${ids.map(id=>`'${id}'`).join(',')}]::uuid[]`;
 run(sql+`insert into auth.users(id,is_anonymous) values ('${guest}',true);
   insert into public.posts(id,user_id,caption,visibility,status) values
   ${ids.map(id=>`('${id}','${owner}','Public card','everyone','ready')`).join(',')};`
  +actor(guest)
  +check('public.joined_uid() is null','Guest fixture unexpectedly joined')
  +check(`(select count(*) from public.read_meal_engagement(${batch}))=20`,'Guest lost engagement on a full profile page')
  +`do $$begin
   begin
    perform public.read_meal_engagement(${batch}||'${posts.everyone}'::uuid);
    raise exception 'Guest batch exceeded the page bound';
   exception when invalid_parameter_value then null;end;
  end$$;`);
});

test('raw likes are visible only to the liker and other viewers use the aggregate count',()=>{
 const {owner,follower,stranger,posts,sql}=mealFixture(),post=posts.everyone;
 run(sql+actor(follower)+`select public.set_meal_like('${post}',true);`
  +actor(stranger)+`select public.set_meal_like('${post}',true);`
  +check(`(select array_agg(user_id) from public.post_likes where post_id='${post}')=array['${stranger}'::uuid]`,'Liker can read another liker row')
  +check(`(select like_count=2 and liked_by_me from public.read_meal_engagement(array['${post}'::uuid]))`,'Liker aggregate does not include both likes')
  +actor(owner)
  +check(`not exists(select 1 from public.post_likes where post_id='${post}')`,'Meal owner can read a like they did not write')
  +check(`(select like_count=2 and not liked_by_me from public.read_meal_engagement(array['${post}'::uuid]))`,'Owner aggregate incorrectly depends on raw like visibility')
  +'reset role;'+anon
  +denied(`(select count(*) from public.post_likes where post_id='${post}')`));
});

test('the shared social write quota limits additions and leaves undo available',()=>{
 const {follower,posts,sql}=mealFixture();
 const throttled=expression=>`do $$begin
  begin perform ${expression};raise exception 'Quota bypass';
  exception when sqlstate 'PT429' then null;end;
 end$$;`;
 run(sql+actor(follower)
  +`select public.set_meal_like('${posts.everyone}',true);
    select set_config('tests.undo_reply',public.add_meal_reply('${posts.everyone}','Undo me')::text,true);
    reset role;
    update public.user_call_hits set hits=100 where user_id='${follower}' and route='social_write';`
  +actor(follower)
  +throttled(`public.set_meal_like('${posts.everyone}',true)`)
  +throttled(`public.add_meal_reply('${posts.everyone}','Over quota')`)
  +check(`not public.set_meal_like('${posts.everyone}',false)`,'Full quota prevented unlike')
  +check(`public.delete_meal_reply('${posts.everyone}',current_setting('tests.undo_reply')::uuid)`,'Full quota prevented reply removal')
  +check(`(select like_count=0 and comment_count=0 from public.read_meal_engagement(array['${posts.everyone}'::uuid]))`,'A rejected mutation wrote engagement'));
});

test('a soft-deleted meal refuses likes, replies and reads even for its owner',()=>{
 const {owner,follower,posts,sql}=mealFixture(),post=posts.everyone;
 const hidden=denied(`public.set_meal_like('${post}',true)`)
  +denied(`public.add_meal_reply('${post}','Hidden')`)
  +denied(`public.read_meal_replies('${post}',null,null,30)`)
  +check(`not exists(select 1 from public.post_likes where post_id='${post}')`,'Soft-deleted meal leaked a like')
  +check(`not exists(select 1 from public.read_meal_engagement(array['${post}'::uuid]))`,'Soft-deleted meal leaked engagement counts');
 run(sql+actor(follower)
  +`select public.set_meal_like('${post}',true);
    select public.add_meal_reply('${post}','Reply before deletion');
    reset role;
    update public.posts set deleted_at=now() where id='${post}';`
  +actor(follower)+hidden+actor(owner)+hidden);
});

test('#1967 an unfinished meal takes no likes and shows no thread to anyone but its owner',()=>{
 const {owner,follower,posts,sql}=mealFixture(),id=posts.followers,status=value=>`reset role;update public.posts set status='${value}' where id='${id}';`;
 let body=sql+actor(follower)+check(`public.set_meal_like('${id}',true)`,'Finished meal cannot be liked')+check(`public.add_meal_reply('${id}','First') is not null`,'Finished meal cannot be answered');
 for(const value of['processing','needs_input','failed'])body+=status(value)+actor(follower)
  +denied(`public.set_meal_like('${id}',true)`)+denied(`public.add_meal_reply('${id}','no')`)+denied(`public.read_meal_replies('${id}',null,null,30)`)+denied(`public.read_meal_reply_media_ids('${id}')`)
  +'reset role;'+actor(owner)+check(`(select count(*) from public.read_meal_replies('${id}',null,null,30))=1`,'Owner lost the thread')+check(`not exists(select 1 from public.read_meal_reply_media_ids('${id}'))`,'Owner cannot read reply photos');
 body+='reset role;'+actor(follower)+check(`not public.set_meal_like('${id}',false)`,'A like could not be taken back')+status('ready')+actor(follower)
  +check(`public.set_meal_like('${id}',true)`,'Like refused after finishing')+check(`public.add_meal_reply('${id}','Second') is not null`,'Reply refused after finishing')+check(`(select count(*) from public.read_meal_replies('${id}',null,null,30))=2`,'Thread missing after finishing');
 run(body);
});
