import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
test('avatar size metadata preserves legacy writers and atomic service-only replacement',()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL;assert.ok(connection,'Disposable TEST_SQL_DATABASE_URL required');const url=new URL(connection);assert.ok(['localhost','127.0.0.1'].includes(url.hostname),'Disposable loopback only');
 const owner=randomUUID(),first=randomUUID(),second=randomUUID(),third=randomUUID();
 const sql=`begin;set local statement_timeout='5s';set local lock_timeout='1s';
 insert into auth.users(id)values('${owner}');
 insert into public.profiles(id,handle,avatar_media_id)values('${owner}','avatar_${owner.slice(0,8)}','${first}');
 do $$begin
 if (select avatar_large_px from public.profiles where id='${owner}')<>256 or (select avatar_size_media_id from public.profiles where id='${owner}') is not null then raise exception 'Legacy default changed';end if;
 if has_function_privilege('authenticated','public.set_avatar_with_cleanup(uuid,uuid,integer)','execute') or has_function_privilege('anon','public.set_avatar_with_cleanup(uuid,uuid,integer)','execute') or has_function_privilege('authenticated','public.set_avatar_with_cleanup(uuid,uuid)','execute') or has_function_privilege('anon','public.set_avatar_with_cleanup(uuid,uuid)','execute') then raise exception 'Privileged avatar RPC exposed';end if;
 end$$;
 set local role service_role;
 select public.set_avatar_with_cleanup('${owner}','${second}',384);
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${second}' and avatar_large_px=384 and avatar_size_media_id='${second}') then raise exception 'New metadata not committed';end if;
 if (select count(*) from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${owner}' and payload->>'avatar_media_id'='${first}')<>1 then raise exception 'Old keys not queued';end if;
 end$$;
 set local role service_role;
 select public.set_avatar_with_cleanup('${owner}','${third}');
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${third}' and avatar_large_px=256 and avatar_size_media_id='${third}') then raise exception 'Older writer compatibility lost';end if;
 begin perform public.set_avatar_with_cleanup('${owner}','${first}',1024);raise exception 'Invalid size admitted';exception when invalid_parameter_value then null;end;
 end$$;
 alter table public.jobs add constraint reject_test_avatar_cleanup check(payload->>'owner_id' is distinct from '${owner}') not valid;
 set local role service_role;
 do $$begin begin perform public.set_avatar_with_cleanup('${owner}','${first}',384);raise exception 'Queue failure swallowed';exception when check_violation then null;end;end$$;
 reset role;
 do $$begin if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${third}' and avatar_large_px=256) then raise exception 'Failed replacement changed profile';end if;end$$;
 select 'AVATAR_VARIANTS_PASS';rollback;`;
 const output=execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1',connection],{input:sql,encoding:'utf8',timeout:15000});assert.match(output,/AVATAR_VARIANTS_PASS/);
});

test('an exact older authenticated ID-only publication cannot inherit384 and queues retired384 cleanup atomically',()=>{
 const connection=process.env.TEST_SQL_DATABASE_URL;assert.ok(connection,'Disposable TEST_SQL_DATABASE_URL required');assert.ok(['localhost','127.0.0.1'].includes(new URL(connection).hostname),'Disposable loopback only');
 const owner=randomUUID(),legacy=randomUUID(),large=randomUUID(),lateOld=randomUUID(),nextLarge=randomUUID(),restoredLarge=randomUUID(),rejected=randomUUID();
 const sql=`begin;set local statement_timeout='5s';set local lock_timeout='1s';
 insert into auth.users(id)values('${owner}');
 insert into public.profiles(id,handle,avatar_media_id)values('${owner}','overlap_${owner.slice(0,8)}','${legacy}');
 set local role authenticated;
 select set_config('request.jwt.claims','{"sub":"${owner}","role":"authenticated"}',true);
 -- New primary publication binds all three values in one owner UPDATE.
 update public.profiles set avatar_media_id='${large}',avatar_large_px=384,avatar_size_media_id='${large}' where id='${owner}';
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${large}' and avatar_large_px=384 and avatar_size_media_id='${large}') then raise exception 'Primary certificate not bound atomically';end if;
 if exists(select 1 from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${owner}') then raise exception 'Certified primary update duplicated direct cleanup';end if;
 end$$;
 -- This is the a40292df primary POST's exact authenticated publication shape.
 set local role authenticated;
 update public.profiles set avatar_media_id='${lateOld}' where id='${owner}';
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${lateOld}' and avatar_large_px=384 and avatar_size_media_id='${large}' and avatar_size_media_id is distinct from avatar_media_id) then raise exception 'Exact old ID-only write not exercised';end if;
 if (select count(*) from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${owner}' and payload->>'avatar_media_id'='${large}')<>1 then raise exception 'Retired384 cleanup missing or duplicated';end if;
 end$$;
 set local role service_role;
 select public.set_avatar_with_cleanup('${owner}','${nextLarge}',384);
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${nextLarge}' and avatar_size_media_id='${nextLarge}' and avatar_large_px=384) then raise exception 'New certificate not rebound';end if;
 if (select count(*) from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${owner}' and payload->>'avatar_media_id'='${lateOld}')<>1 then raise exception 'New RPC cleanup duplicated';end if;
 end$$;
 -- The old primary DELETE also changes only the ID, to NULL.
 set local role authenticated;
 update public.profiles set avatar_media_id=null where id='${owner}';
 reset role;
 do $$begin
 if exists(select 1 from public.profiles where id='${owner}' and avatar_media_id is not null) then raise exception 'Old direct DELETE not exercised';end if;
 if (select count(*) from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${owner}' and payload->>'avatar_media_id'='${nextLarge}')<>1 then raise exception 'NULL transition lost384 cleanup';end if;
 end$$;
 set local role service_role;
 select public.set_avatar_with_cleanup('${owner}','${restoredLarge}',384);
 reset role;
 alter table public.jobs add constraint reject_overlap_avatar_cleanup check(payload->>'owner_id' is distinct from '${owner}') not valid;
 set local role authenticated;
 do $$begin
 begin update public.profiles set avatar_media_id='${rejected}' where id='${owner}';raise exception 'Old update swallowed cleanup failure';exception when check_violation then null;end;
 begin update public.profiles set avatar_media_id=null where id='${owner}';raise exception 'Old DELETE swallowed cleanup failure';exception when check_violation then null;end;
 end$$;
 reset role;
 do $$begin if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${restoredLarge}' and avatar_size_media_id='${restoredLarge}') then raise exception 'Failed legacy cleanup changed current identity';end if;end$$;
 select 'AVATAR_OVERLAP_PASS';rollback;`;
 const output=execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1',connection],{input:sql,encoding:'utf8',timeout:15000});assert.match(output,/AVATAR_OVERLAP_PASS/);
});
