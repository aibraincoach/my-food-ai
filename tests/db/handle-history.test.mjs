import test from 'node:test';
import {actor, anon, check, fixture, run} from './sharing-helpers.mjs';

test('a left handle is reserved for 14 days, redirects to the current handle, and nobody else can take it', () => {
  const {owner, follower, sql} = fixture();
  const old = 'public_' + owner.slice(0, 8);
  const next = 'renamed_' + owner.slice(0, 8);
  run(sql +
    actor(owner) +
    `update public.profiles set handle='${next}' where id='${owner}';` +
    check(`not has_table_privilege(current_user,'public.handle_history','select')`, 'Clients could read handle history') +
    check(`not has_function_privilege(current_user,'public.guard_profile_handle()','execute')`, 'Clients could call the handle guard directly') +
    actor(follower) +
    `do $$ begin
       begin
         update public.profiles set handle='${old}' where id='${follower}';
         raise exception 'another account took a reserved handle';
       exception when unique_violation then null;
       end;
     end $$;` +
    `reset role;` +
    `do $$ declare new_user uuid := gen_random_uuid(); begin
       insert into auth.users(id) values (new_user);
       begin
         insert into public.profiles(id,handle) values (new_user,'${old}');
         raise exception 'a new signup took a reserved handle';
       exception when unique_violation then null;
       end;
     end $$;` +
    check(`public.resolve_previous_handle('${old}')='${next}'`, 'Old handle did not resolve to the new handle') +
    check(`public.resolve_previous_handle('${old.toUpperCase()}')='${next}'`, 'Old handle lookup was not case-insensitive') +
    check(`(select count(*)=1 from public.handle_history where old_handle='${old}' and user_id='${owner}')`, 'Handle history was not recorded') +
    anon +
    check(`public.resolve_previous_handle('${old}')='${next}'`, 'Signed-out visitors could not follow an old handle link') +
    check(`not has_function_privilege(current_user,'public.guard_profile_handle()','execute')`, 'Signed-out visitors could call the handle guard'));
});

test('an expired reservation stops redirecting and frees the handle for another account', () => {
  const {owner, follower, sql} = fixture();
  const old = 'public_' + owner.slice(0, 8);
  const next = 'renamed_' + owner.slice(0, 8);
  run(sql +
    actor(owner) +
    `update public.profiles set handle='${next}' where id='${owner}';` +
    `reset role;` +
    `update public.handle_history set changed_at = now() - interval '15 days' where old_handle='${old}';` +
    check(`public.resolve_previous_handle('${old}') is null`, 'An expired reservation still redirects') +
    actor(follower) +
    `update public.profiles set handle='${old}' where id='${follower}';` +
    `reset role;` +
    check(`(select handle from public.profiles where id='${follower}')='${old}'`, 'An expired reservation blocked another account'));
});

test('the owner can take their own old handle back and the reservation moves to the handle just left', () => {
  const {owner, follower, sql} = fixture();
  const old = 'public_' + owner.slice(0, 8);
  const next = 'renamed_' + owner.slice(0, 8);
  run(sql +
    actor(owner) +
    `update public.profiles set handle='${next}' where id='${owner}';` +
    actor(follower) +
    `do $$ begin
       begin
         update public.profiles set handle='${old}' where id='${follower}';
         raise exception 'another account took a reserved handle';
       exception when unique_violation then null;
       end;
     end $$;` +
    actor(owner) +
    `update public.profiles set handle='${old}' where id='${owner}';` +
    `reset role;` +
    check(`(select handle from public.profiles where id='${owner}')='${old}'`, 'Owner could not take their own old handle back') +
    check(`public.resolve_previous_handle('${old}') is null`, 'Reclaimed handle still redirects') +
    check(`public.resolve_previous_handle('${next}')='${old}'`, 'The handle just left was not reserved') +
    check(`(select count(*)=0 from public.handle_history where old_handle='${old}')`, 'Reclaimed handle kept its reservation'));
});

test('a case-only rename does not create a reservation or redirect', () => {
  const {owner, sql} = fixture();
  const old = 'public_' + owner.slice(0, 8);
  run(sql +
    actor(owner) +
    `update public.profiles set handle='${old.toUpperCase()}' where id='${owner}';` +
    `reset role;` +
    check(`(select handle from public.profiles where id='${owner}')='${old.toUpperCase()}'`, 'Case-only rename was refused') +
    check(`(select count(*)=0 from public.handle_history where user_id='${owner}')`, 'Case-only rename reserved the handle') +
    check(`public.resolve_previous_handle('${old}') is null`, 'Case-only rename redirected'));
});

test('active reservations per account are capped at five, keeping the newest', () => {
  const {owner, sql} = fixture();
  const initial = 'public_' + owner.slice(0, 8);
  const names = Array.from({length: 7}, (_, i) => `cap${i}_` + owner.slice(0, 8));
  // initial -> names[0] -> names[1] ... -> names[6] creates 7 reservations:
  // initial and names[0..5]; the newest five (names[1..5]) stay reserved.
  let statements = sql + actor(owner);
  statements += `update public.profiles set handle='${names[0]}' where id='${owner}';`;
  for (let i = 0; i < 6; i++) statements += `update public.profiles set handle='${names[i + 1]}' where id='${owner}';`;
  run(statements +
    `reset role;` +
    check(`(select handle from public.profiles where id='${owner}')='${names[6]}'`, 'Final handle was not stored') +
    check(`(select count(*)=5 from public.handle_history where user_id='${owner}')`, 'Reservation cap did not keep five rows') +
    check(`public.resolve_previous_handle('${initial}') is null`, 'Oldest fixture handle was not evicted by the cap') +
    check(`public.resolve_previous_handle('${names[0]}') is null`, 'Seventh-oldest reservation was not evicted by the cap') +
    check(`public.resolve_previous_handle('${names[1]}')='${names[6]}'`, 'Oldest kept reservation did not resolve') +
    check(`public.resolve_previous_handle('${names[5]}')='${names[6]}'`, 'Newest reservation did not resolve'));
});
