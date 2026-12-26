import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {actor, anon, check, fixture, publicFeedEatenAt, run, runCommitted, cleanupCommittedPublicFeedFixtures} from './sharing-helpers.mjs';

test.before(()=>{runCommitted(cleanupCommittedPublicFeedFixtures());});

function setup() {
  const {owner, follower, posts, sql} = fixture();
  const neighbour = randomUUID(), own = randomUUID(), neighbourMeal = randomUUID();
  const extra = [randomUUID(), randomUUID(), randomUUID()];
  const ownedPhotos = [...Object.values(posts), ...extra];
  return {
    owner, follower, posts, own, neighbourMeal, extra,
    ownerHandle: 'public_'+owner.slice(0,8),
    followerHandle: 'public_'+follower.slice(0,8),
    sql: sql+ `
      insert into auth.users(id) values ('${neighbour}');
      insert into public.profiles(id,handle) values ('${neighbour}','discover_${neighbour.slice(0,8)}');
      update public.posts set eaten_at=${publicFeedEatenAt(10)} where id='${posts.everyone}';
      insert into public.posts(id,user_id,status,visibility,eaten_at) values
        ('${own}','${follower}','ready','everyone',${publicFeedEatenAt(20)}),
        ('${neighbourMeal}','${neighbour}','ready','everyone',${publicFeedEatenAt(30)}),
        ${extra.map((id,index)=>`('${id}','${owner}','ready','everyone',${publicFeedEatenAt(index+1)})`).join(',')};
      insert into public.post_media(post_id,storage_path,kind) values
        ${[...ownedPhotos.map(id=>[id,owner]),[own,follower],[neighbourMeal,neighbour]].map(([id,user])=>`('${id}','${user}/${id}/0.jpg','photo')`).join(',')};
      update public.posts set eaten_at=${publicFeedEatenAt(40)} where id='${posts.processing}';
      update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now()
      where post_id in ('${[...ownedPhotos,own,neighbourMeal].join("','")}') and post_id<>'${extra[2]}';`,
  };
}

test('Discover Meals preserves chronological order, excludes own/private/held meals and serves anonymous viewers', () => {
  const {sql,follower,posts,own,neighbourMeal,extra} = setup();
  const third = `(select id from public.discover_meal_ids(null,null,3) offset 2 limit 1)`;
  run(sql+actor(follower)
    +check(`(select array_agg(id) from public.discover_meal_ids(null,null,3))=array['${extra[0]}'::uuid,'${extra[1]}'::uuid,'${posts.everyone}'::uuid]`, 'Newest public page was not in order')
    +check(`(select has_more and follow_state='accepted' from public.discover_meal_ids(null,null,3) where id=${third})`, 'Follow state or next page was missing')
    +check(`(select array_agg(id) from public.discover_meal_ids((select eaten_at from public.discover_meal_ids(null,null,3) where id=${third}),${third},3))=array['${neighbourMeal}'::uuid,'${posts.processing}'::uuid]`, 'Cursor leaked own or ineligible posts, or missed one whose numbers are on their way')
    +'reset role;'+actor(follower)
    +check(`(select array_agg(id) from public.discover_meal_ids(null,null,12) where follow_state is distinct from 'accepted')=array['${neighbourMeal}'::uuid]`, 'Home continuation admitted an own or nonpublic meal, or a meal from an accepted follow')
    +'reset role;'+anon
    +check(`exists(select 1 from public.discover_meal_ids(null,null,12) where id='${own}' and follow_state is null)`, 'Anonymous could not see a public photo')
    +check(`not exists(select 1 from public.discover_meal_ids(null,null,12) where id in ('${posts.only_me}','${posts.followers}','${posts.deleted}','${extra[2]}'))`, 'Anonymous saw an ineligible meal'));
});

test('Discover People counts eligible meals, limits photo previews and excludes accepted follows and self', () => {
  const {sql,owner,follower,ownerHandle,followerHandle} = setup();
  run(sql+actor(follower)
    +check(`not exists(select 1 from public.discover_people(null,null,12) where handle in ('${ownerHandle}','${followerHandle}'))`, 'People included own or followed account')
    +'reset role;'
    +`update public.follows set status='pending' where follower_id='${follower}' and followee_id='${owner}';`
    +actor(follower)
    +check(`(select meal_count=4 and cardinality(photos)=3 and follow_state='pending' from public.discover_people(null,null,12) where handle='${ownerHandle}')`, 'People counted private or held meals or missed pending state')
    +'reset role;'+anon
    +check(`(select meal_count=4 and cardinality(photos)=3 and follow_state is null from public.discover_people(null,null,12) where handle='${ownerHandle}')`, 'Anonymous People projection was wrong'));
});

test('Discover marks credited examples without follow controls and pages People without repeats', () => {
  const {sql, ownerHandle, followerHandle, neighbourMeal, follower, extra} = setup();
  run(sql+`
    insert into public.follows(follower_id,followee_id,status)
     select '${follower}',user_id,'pending' from public.posts where id='${neighbourMeal}';
    insert into public.official_example_accounts(user_id,enabled)
     select user_id,true from public.posts where id='${neighbourMeal}';
    insert into public.official_example_meals(post_id,user_id)
     select id,user_id from public.posts where id='${neighbourMeal}';
    insert into public.official_example_photo_credits(media_id,author,source_url,licence,licence_url)
     select id,'Fixture','https://commons.wikimedia.org/wiki/File:Discover_fixture.jpg','CC0 1.0',
       'https://creativecommons.org/publicdomain/zero/1.0/' from public.post_media where post_id='${neighbourMeal}';
    do $$begin
      begin
        insert into public.follows(follower_id,followee_id,status)
         select '${follower}',user_id,'pending' from public.posts where id='${neighbourMeal}';
        raise exception 'Example account follow allowed';
      exception when insufficient_privilege then null;
      end;
    end$$;
    select set_config('tests.held_photo',(select id::text from public.post_media where post_id='${extra[2]}'),true);`
    +actor(follower)
    +check(`(select follow_state is null from public.discover_meal_ids(null,null,12) where id='${neighbourMeal}')`,'Example meal exposed a follow state')
    +check(`(select example and follow_state is null from public.discover_people(null,null,12) where last_post_id='${neighbourMeal}')`,'Example person lost its marker or exposed a follow state')
    +'reset role;'+anon
    +check(`(select handle='${ownerHandle}' and has_more from public.discover_people(null,null,1))`,'Newest contributor did not lead the People page')
    +check(`(select not exists(select 1 from unnest(photos) path where path like '%'||current_setting('tests.held_photo')||'%') from public.discover_people(null,null,1))`,'Held photo escaped into People previews')
    +check(`(select handle='${followerHandle}' from public.discover_people(
      (select last_eaten_at from public.discover_people(null,null,1)),
      (select last_post_id from public.discover_people(null,null,1)),1))`,'People cursor repeated or skipped a contributor'));
});
