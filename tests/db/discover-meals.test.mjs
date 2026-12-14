import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {actor, check, fixture, run} from './sharing-helpers.mjs';

test('discover excludes invisible, own and followed meals and pages across a held meal', () => {
  const {follower: viewer, sql} = fixture();
  const prospect = randomUUID(), noHandle = randomUUID(), example = randomUUID(), disabledExample = randomUUID();
  const latest = '11000000-0000-4000-8000-000000000011';
  const next = '11000000-0000-4000-8000-000000000009';
  const held = '11000000-0000-4000-8000-000000000010';
  const exampleMeal = '11000000-0000-4000-8000-000000000012', exampleMedia = randomUUID();
  const sameTime = '2026-01-01T12:00:00Z';
  const newPosts = [
    [latest, prospect, 'everyone', sameTime],
    [next, prospect, 'everyone', sameTime],
    [held, prospect, 'everyone', sameTime],
    [randomUUID(), prospect, 'followers', sameTime],
    [randomUUID(), prospect, 'only_me', sameTime],
    [randomUUID(), viewer, 'everyone', sameTime],
    [randomUUID(), noHandle, 'everyone', sameTime],
    [exampleMeal, example, 'everyone', sameTime],
    [randomUUID(), disabledExample, 'everyone', sameTime],
  ];
  run(`
    ${sql}
    insert into auth.users(id,is_anonymous) values ('${prospect}',false),('${noHandle}',true),('${example}',false),('${disabledExample}',false);
    insert into public.profiles(id,handle) values ('${prospect}','discover_${prospect.slice(0,8)}'),('${example}','example_${example.slice(0,8)}'),('${disabledExample}','exoff_${disabledExample.slice(0,8)}');
    insert into public.official_example_accounts(user_id,enabled) values ('${example}',true),('${disabledExample}',false);
    -- Account upgraded, profile handle selection has not completed.
    update auth.users set is_anonymous=false where id='${noHandle}';
    insert into public.follows(follower_id,followee_id,status) values ('${viewer}','${prospect}','pending');
    insert into public.posts(id,user_id,visibility,status,eaten_at) values
      ${newPosts.map(([id, user, visibility, at])=>`('${id}','${user}','${visibility}','ready','${at}')`).join(',')};
    insert into public.post_media(post_id,storage_path,position,kind)
      values ('${held}','${prospect}/${held}/0.jpg',0,'photo');
    -- Invisible for their own reasons: deleted, still processing, and an
    -- ordinary person's meal registered as an official example.
    insert into public.posts(id,user_id,visibility,status,eaten_at,deleted_at) values
      ('11000000-0000-4000-8000-000000000013','${prospect}','everyone','ready','${sameTime}',now()),
      ('11000000-0000-4000-8000-000000000014','${prospect}','everyone','processing','${sameTime}',null),
      ('11000000-0000-4000-8000-000000000015','${prospect}','everyone','ready','${sameTime}',null);
    insert into public.official_example_meals(post_id,user_id) values ('11000000-0000-4000-8000-000000000015','${example}');
    -- A fully ready, credited and screened official example: the public
    -- projector would show it, so only the discover rule can keep it out.
    insert into public.post_media(id,post_id,storage_path,position,kind)
      values ('${exampleMedia}','${exampleMeal}','${example}/${exampleMeal}/0.jpg',0,'photo');
    update public.post_photo_screens set verdict='none',source_sha256=repeat('a',64),decided_at=now() where media_id='${exampleMedia}';
    insert into public.official_example_meals(post_id,user_id) values ('${exampleMeal}','${example}');
    insert into public.official_example_photo_credits(media_id,author,source_url,licence,licence_url)
      values ('${exampleMedia}','Synthetic test author','https://commons.wikimedia.org/wiki/File:Test.jpg','CC BY-SA 4.0','https://creativecommons.org/licenses/by-sa/4.0/');
    ${check(`public.official_example_ready('${exampleMeal}') and exists(select 1 from public.read_public_meals(array['${exampleMeal}'::uuid]))`, 'Example control is not publicly visible')}
    ${check("not has_function_privilege('anon','public.read_discover_meals(timestamptz,uuid,integer)','execute')", 'Anon can discover')}
    ${actor(viewer)}
    ${check(`(select array_agg(value->>'id') from public.read_discover_meals(null,null,50) as d(value))=array['${latest}','${next}']`, 'Discover audience or stable order mismatch')}
    ${check(`(select value->>'id' from public.read_discover_meals('${sameTime}','${latest}',1) as d(value))='${next}'`, 'Filtered meal ended the next page')}
    ${check(`(select value->>'follow_state' from public.read_discover_meals(null,null,1) as d(value))='pending'`, 'Pending state missing')}
    do $$begin
      begin perform public.read_discover_meals(null,'${latest}',1); raise exception 'invalid cursor accepted';
      exception when sqlstate '22023' then null; end;
      begin perform public.read_discover_meals(null,null,51); raise exception 'invalid limit accepted';
      exception when sqlstate '22023' then null; end;
      begin perform public.read_discover_meals(null,null,0); raise exception 'zero limit accepted';
      exception when sqlstate '22023' then null; end;
      begin perform public.read_discover_meals(null,null,null); raise exception 'null limit accepted';
      exception when sqlstate '22023' then null; end;
    end$$;
    reset role;
    update public.follows set status='accepted' where follower_id='${viewer}' and followee_id='${prospect}';
    ${actor(viewer)}
    ${check(`not exists(select 1 from public.read_discover_meals(null,null,50) as d(value) where value->>'id' in ('${latest}','${next}'))`, 'Accepted follow still in Discover')}
    reset role;
    delete from public.follows where follower_id='${viewer}' and followee_id='${prospect}';
    ${actor(viewer)}
    ${check("(select value->>'follow_state' from public.read_discover_meals(null,null,1) as d(value))='none'", 'Missing none state')}
    reset role;
    ${actor(noHandle)}
    do $$begin
      begin perform public.read_discover_meals(null,null,1); raise exception 'viewer without a handle read Discover';
      exception when sqlstate '42501' then null; end;
    end$$;
    reset role;
    set local role anon;
    do $$begin
      begin perform public.read_discover_meals(null,null,1); raise exception 'anon read Discover';
      exception when sqlstate '42501' then null; end;
    end$$;
    reset role;
  `);
});
