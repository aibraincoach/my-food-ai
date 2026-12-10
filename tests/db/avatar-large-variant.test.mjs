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
 if (select avatar_large_px from public.profiles where id='${owner}')<>256 then raise exception 'Legacy default changed';end if;
 if has_function_privilege('authenticated','public.set_avatar_with_cleanup(uuid,uuid,integer)','execute') or has_function_privilege('anon','public.set_avatar_with_cleanup(uuid,uuid,integer)','execute') or has_function_privilege('authenticated','public.set_avatar_with_cleanup(uuid,uuid)','execute') or has_function_privilege('anon','public.set_avatar_with_cleanup(uuid,uuid)','execute') then raise exception 'Privileged avatar RPC exposed';end if;
 end$$;
 set local role service_role;
 select public.set_avatar_with_cleanup('${owner}','${second}',384);
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${second}' and avatar_large_px=384) then raise exception 'New metadata not committed';end if;
 if (select count(*) from public.jobs where kind='media_cleanup' and payload->>'owner_id'='${owner}' and payload->>'avatar_media_id'='${first}')<>1 then raise exception 'Old keys not queued';end if;
 end$$;
 set local role service_role;
 select public.set_avatar_with_cleanup('${owner}','${third}');
 reset role;
 do $$begin
 if not exists(select 1 from public.profiles where id='${owner}' and avatar_media_id='${third}' and avatar_large_px=256) then raise exception 'Older writer compatibility lost';end if;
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
