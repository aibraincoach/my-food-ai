import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {actor, check, run} from './sharing-helpers.mjs';

const refusal = sql => `do $$begin begin ${sql}; raise exception 'Expected refusal'; exception when insufficient_privilege or sqlstate '42501' then null; end; end$$;`;

test('touch_app_presence requires a joined identity', () => {
  const guest = randomUUID();
  run(`insert into auth.users(id,is_anonymous)values('${guest}',true);`
    + actor(guest)
    + check('public.joined_uid() is null', 'Anonymous caller is not joined')
    + refusal('select public.touch_app_presence()'));
});

test('touch_app_presence updates app_open_at for a joined user', () => {
  const joined = randomUUID();
  run(`insert into auth.users(id)values('${joined}');
  insert into public.profiles(id,handle)values('${joined}','touch_${joined.slice(0, 8)}');`
    + actor(joined)
    + check('public.touch_app_presence() is not null', 'Joined caller can touch presence')
    + check(`(select app_open_at from public.profiles where id='${joined}') is not null`, 'touch_app_presence writes app_open_at'));
});