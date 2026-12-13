import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {actor, check, fixture, run} from './sharing-helpers.mjs';

test('discover excludes invisible, own and followed meals and pages across a held meal', () => {
  const {follower: viewer, sql} = fixture();
  const prospect = randomUUID(), noHandle = randomUUID();
  const latest = '11000000-0000-4000-8000-000000000011';
  const next = '11000000-0000-4000-8000-000000000009';
  const held = '11000000-0000-4000-8000-000000000010';
  const sameTime = '2026-01-01T12:00:00Z';
  const newPosts = [
    [latest, prospect, 'everyone', sameTime],
    [next, prospect, 'everyone', sameTime],
    [held, prospect, 'everyone', sameTime],
    [randomUUID(), prospect, 'followers', sameTime],
    [randomUUID(), prospect, 'only_me', sameTime],
    [randomUUID(), viewer, 'everyone', sameTime],
    [randomUUID(), noHandle, 'everyone', sameTime],
  ];
  run(`
    ${sql}
    insert into auth.users(id,is_anonymous) values ('${prospect}',false),('${noHandle}',true);
    insert into public.profiles(id,handle) values ('${prospect}','discover_${prospect.slice(0,8)}');
    -- Account upgraded, profile handle selection has not completed.
    update auth.users set is_anonymous=false where id='${noHandle}';
    insert into public.follows(follower_id,followee_id,status) values ('${viewer}','${prospect}','pending');
    insert into public.posts(id,user_id,visibility,status,eaten_at) values
      ${newPosts.map(([id, user, visibility, at])=>`('${id}','${user}','${visibility}','ready','${at}')`).join(',')};
    insert into public.post_media(post_id,storage_path,position,kind)
      values ('${held}','${prospect}/${held}/0.jpg',0,'photo');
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
    end$$;
    reset role;
    delete from public.follows where follower_id='${viewer}' and followee_id='${prospect}';
    ${actor(viewer)}
    ${check("(select value->>'follow_state' from public.read_discover_meals(null,null,1) as d(value))='none'", 'Missing none state')}
  `);
});
