import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {run} from './sharing-helpers.mjs';

test('profiles RLS hides another user row so peer cannot read app_open_at', () => {
  const owner = randomUUID();
  const other = randomUUID();
  run(`do $t$ declare seen timestamptz; begin
  insert into auth.users(id)values('${owner}'),('${other}');
  insert into public.profiles(id,handle)values('${owner}','open_owner_${owner.slice(0, 8)}'),('${other}','open_other_${other.slice(0, 8)}');
  perform set_config('request.jwt.claims',jsonb_build_object('sub','${owner}','role','authenticated')::text,true);
  perform set_config('role','authenticated',true);
  perform public.touch_app_presence();
  perform set_config('request.jwt.claims',jsonb_build_object('sub','${other}','role','authenticated')::text,true);
  select app_open_at into seen from public.profiles where id='${owner}';
  if seen is not null then raise exception 'peer read app_open_at: %', seen; end if;
 end $t$;`);
});