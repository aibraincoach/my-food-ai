import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {run} from './sharing-helpers.mjs';

test('claim_due_meal_group_notification skips users with a fresh app_open_at', () => {
  const u = randomUUID();
  const p1 = randomUUID();
  const p2 = randomUUID();
  const p3 = randomUUID();
  const q = randomUUID();
  run(`do $t$ declare c jsonb; q uuid := '${q}'; begin
  insert into auth.users(id)values('${u}');
  insert into public.profiles(id,handle,group_notify)values('${u}','claim_open_${u.slice(0, 8)}',true);
  insert into public.posts(id,user_id,caption,eaten_at,status,visibility)values
   ('${p1}','${u}','a',now()-interval '20 minutes','ready','everyone'),
   ('${p2}','${u}','b',now()-interval '18 minutes','ready','everyone'),
   ('${p3}','${u}','c',now()-interval '16 minutes','ready','everyone');
  insert into public.meal_group_questions(id,user_id,anchor_post_id,post_ids,last_photo_at,due_at,created_at)values
   ('${q}','${u}','${p1}',array['${p1}'::uuid,'${p2}'::uuid,'${p3}'::uuid],now()-interval '16 minutes',now()-interval '5 minutes',now()-interval '35 minutes');
  update public.profiles set app_open_at=clock_timestamp() where id='${u}';
  perform set_config('role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  c:=public.claim_due_meal_group_notification();
  if c is not null and (c->>'id')::uuid = q then raise exception 'fresh app_open_at claimed fixture: %', c; end if;
  if (select send_claimed_at from public.meal_group_questions where id=q) is not null then
    raise exception 'fresh app_open_at leased fixture question';
  end if;
  update public.profiles set app_open_at=clock_timestamp()-interval '2 minutes' where id='${u}';
  c:=public.claim_due_meal_group_notification();
  if c is null or (c->>'id')::uuid <> q then raise exception 'stale app_open_at did not claim fixture: %', c; end if;
 end $t$;`);
});