import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {actor, anon, check, fixture, run} from './sharing-helpers.mjs';

test('meal reaction audiences, screening, deletion and caps', () => {
  const {owner, follower, posts, sql} = fixture();
  const stranger = randomUUID();
  const allowed = randomUUID(), pending = randomUUID(), blocked = randomUUID();
  const read = post => `public.read_meal_reactions('${post}')`;
  const pub = read(posts.everyone);
  run(`
    ${sql}
    insert into auth.users(id) values ('${stranger}');
    insert into public.profiles(id,handle) values ('${stranger}','stranger_${stranger.slice(0,8)}');
    insert into public.meal_comments(id,post_id,author_id,body,screen_status) values
      ('${allowed}','${posts.everyone}','${follower}','Public allowed','allowed'),
      ('${pending}','${posts.everyone}','${follower}','Pending review','pending'),
      ('${blocked}','${posts.everyone}','${follower}','Blocked content','blocked');
    ${check("not has_table_privilege('anon','public.meal_comments','select') and not has_table_privilege('authenticated','public.meal_comments','update')", 'Direct grants expose reaction records')}
    ${anon}
    ${check(`(${pub}->>'comment_count')::int=1 and jsonb_array_length(${pub}->'comments')=1`, 'Anon must see only allowed public comments')}
    ${check(`${read(posts.followers)} is null and ${read(posts.only_me)} is null`, 'Anon audience leak')}
    ${check("not has_function_privilege('anon','public.add_meal_comment(uuid,text)','execute')", 'Anon can post')}
    reset role;
    ${actor(stranger)}
    ${check(`jsonb_array_length(${pub}->'comments')=1 and ${read(posts.followers)} is null`, 'Stranger audience leak')}
    ${check(`not public.delete_meal_comment('${allowed}')`, 'Stranger deleted a comment')}
    reset role;
    ${actor(follower)}
    ${check(`${read(posts.followers)} is not null and ${read(posts.only_me)} is null`, 'Follower audience mismatch')}
    ${check(`jsonb_array_length(${pub}->'comments')=3 and (${pub}->>'comment_count')::int=1`, 'Author count or visibility mismatch')}
    ${check(`exists(select 1 from jsonb_array_elements(${pub}->'comments') as c where c->>'id'='${blocked}' and c->>'body' is null)`, 'Blocked text leaked to response')}
    select public.set_meal_like('${posts.everyone}',true);
    select public.set_meal_like('${posts.everyone}',true);
    ${check(`(${pub}->>'like_count')::int=1 and (${pub}->>'liked_by_me')::boolean`, 'Like is not idempotent')}
    select public.add_meal_comment('${posts.everyone}','New pending');
    ${check(`public.delete_meal_comment('${blocked}')`, 'Author cannot delete own comment')}
    reset role;
    ${check("exists(select 1 from public.jobs j join public.meal_comments c on c.id::text=j.payload->>'comment_id' where j.post_id is null and j.kind='screen_meal_comment' and c.body='New pending' and c.screen_status='pending')", 'Pending write lacks durable screening job')}
    ${actor(owner)}
    ${check(`jsonb_array_length(${pub}->'comments')=3 and (${pub}->>'comment_count')::int=1`, 'Owner cannot see pending or sees it counted')}
    ${check("jsonb_array_length(public.read_my_meal_reaction_activity())=2", 'Activity included a pending comment')}
    ${check(`public.delete_meal_comment('${allowed}')`, 'Owner cannot delete comment')}
    reset role;
    update public.posts set visibility='only_me' where id='${posts.everyone}';
    ${actor(follower)}
    ${check(`${pub} is null`, 'Visibility change did not hide reactions immediately')}
    reset role;
    insert into public.user_call_hits(user_id,route,hour,hits) values
      ('${stranger}','meal_like',date_trunc('minute',clock_timestamp()),60),
      ('${stranger}','meal_comment',date_trunc('minute',clock_timestamp()),20);
    ${actor(stranger)}
    do $$begin
      begin perform public.set_meal_like('${posts.processing}',true); raise exception 'like cap failed';
      exception when sqlstate 'PT429' then null; end;
      begin perform public.add_meal_comment('${posts.processing}','Rate limited'); raise exception 'comment cap failed';
      exception when sqlstate 'PT429' then null; end;
    end$$;
    reset role;
    insert into public.meal_comments(post_id,author_id,body)
      select '${posts.only_me}','${owner}','Fixture' from generate_series(1,500);
    ${actor(owner)}
    do $$begin
      perform public.add_meal_comment('${posts.only_me}','Over cap');
      raise exception 'per-meal cap failed';
    exception when sqlstate 'PT409' then null; end$$;
    reset role;
    delete from auth.users where id='${follower}';
    ${check(`not exists(select 1 from public.meal_likes where user_id='${follower}') and not exists(select 1 from public.meal_comments where author_id='${follower}')`, 'Account reactions survived deletion')}
    delete from public.posts where id='${posts.only_me}';
    ${check(`not exists(select 1 from public.meal_comments where post_id='${posts.only_me}')`, 'Comments survived meal deletion')}
  `);
});
