// Actual migrated disposable SQL only. Every ordinary fixture rolls back.
import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{spawn,spawnSync}from'node:child_process';import{randomUUID}from'node:crypto';
const url=process.env.TEST_SQL_DATABASE_URL??process.env.SUPABASE_DB_URL;
function local(){assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'Disposable local DB only');}
const args=()=>['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'];
function run(input,ok=true){local();const r=spawnSync('psql',args(),{input,encoding:'utf8',timeout:12000});assert.ifError(r.error);if(ok)assert.equal(r.status,0,r.stderr);return r;}
const rollback=readFileSync(new URL('../../supabase/rollback/0134_agent_access_kinds.down.sql',import.meta.url),'utf8');
const innerRollback=rollback.replace(/^begin;\n/,'').replace(/\ncommit;\n$/,'');
const seed=String.raw`
create function pg_temp.agent_fixture()returns table(u uuid,foreign_u uuid,rw uuid,ro uuid,p uuid,foreign_p uuid)language plpgsql as $f$
begin
 u:=gen_random_uuid();foreign_u:=gen_random_uuid();rw:=gen_random_uuid();ro:=gen_random_uuid();p:=gen_random_uuid();foreign_p:=gen_random_uuid();
 insert into auth.users(id)values(u),(foreign_u);insert into public.profiles(id,handle)values(u,'agent-'||u),(foreign_u,'agent-'||foreign_u);
 insert into public.agent_tokens(id,user_id,name,token_hash,token_last4)values(rw,u,'Existing RW',encode(gen_random_bytes(32),'hex'),'rw00');
 insert into public.agent_tokens(id,user_id,name,token_hash,token_last4,mode)values(ro,u,'RO',encode(gen_random_bytes(32),'hex'),'ro00','read_only');
 insert into public.posts(id,user_id,status,analysis_initialized_at,render_time_zone)values(p,u,'ready',now(),'UTC'),(foreign_p,foreign_u,'ready',now(),'UTC');
 return next;
end $f$;
`;
test('actual RO/RW SQL operation matrix keeps full correction DTO and immutable owner mode',()=>{
 const r=run('begin;'+seed+String.raw`
 do $t$declare f record;v_comment public.post_comments;logged uuid;legacy_logged uuid;begin
 select * into f from pg_temp.agent_fixture();
 if(select mode from public.agent_tokens where id=f.rw)<>'read_write'then raise exception 'Existing/default key lost RW';end if;
 for n in 1..2 loop
  if not public.agent_hit(case when n=1 then f.rw else f.ro end,60)then raise exception 'Mode cannot use shared read limiter';end if;
 end loop;
 begin perform public.agent_log_meal(f.u,f.ro,'RO',now()-interval'1hour');raise exception 'RO legacy log allowed';exception when sqlstate'PT403'then null;end;
 begin perform public.agent_log_meal(f.u,f.ro,'RO',now()-interval'1hour','UTC');raise exception 'RO current log allowed';exception when sqlstate'PT403'then null;end;
 begin perform public.agent_correct_meal(f.u,f.ro,f.p,'RO');raise exception 'RO correction allowed';exception when sqlstate'PT403'then null;end;
 legacy_logged:=public.agent_log_meal(f.u,f.rw,'RW old caller',now()-interval'1hour');
 if not exists(select 1 from public.posts where id=legacy_logged and agent_token_id=f.rw and user_id=f.u)then raise exception 'Old RW caller changed';end if;
 logged:=public.agent_log_meal(f.u,f.rw,'RW',now()-interval'1hour','UTC');
 if not exists(select 1 from public.posts where id=logged and agent_token_id=f.rw and user_id=f.u)then raise exception 'RW publication changed';end if;
 v_comment:=public.agent_correct_meal(f.u,f.rw,f.p,'RW correction');
 if v_comment.id is null or v_comment.body<>'RW correction'or v_comment.author<>'user'or v_comment.post_id<>f.p then raise exception 'Correction DTO changed';end if;
 if to_jsonb(v_comment)is distinct from(select to_jsonb(c)from public.post_comments c where id=v_comment.id)then raise exception 'Composite correction DTO narrowed';end if;
 if(select prorettype from pg_proc where oid='public.agent_correct_meal(uuid,uuid,uuid,text)'::regprocedure)is distinct from(select prorettype from pg_proc where oid='public.append_post_comment(uuid,uuid,text,uuid)'::regprocedure)then raise exception 'RPC return shape changed';end if;
 if(select count(*)from public.agent_activity where token_id=f.rw and action='corrected'and post_id=f.p)<>1 then raise exception 'Correction activity not atomic';end if;
 begin perform public.agent_correct_meal(f.u,f.rw,f.foreign_p,'Foreign meal');raise exception 'Foreign meal allowed';exception when insufficient_privilege then null;end;
 begin perform public.agent_correct_meal(f.foreign_u,f.rw,f.p,'Foreign');raise exception 'Foreign token owner allowed';exception when sqlstate'PT401' then null;end;
 update public.agent_tokens set revoked_at=now()where id=f.rw;
 begin perform public.agent_hit(f.rw,60);raise exception 'Revoked token read allowed';exception when sqlstate'PT401'then null;end;
 begin perform public.agent_correct_meal(f.u,f.rw,f.p,'Revoked');raise exception 'Revoked correction allowed';exception when sqlstate'PT401' then null;end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',f.u,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 begin update public.agent_tokens set mode='read_write'where id=f.ro;raise exception 'Owner escalated RO';exception when insufficient_privilege then null;end;
 execute 'reset role';
 end $t$;rollback;`);assert.equal(r.status,0);
});
test('late agent activity failure rolls back the reused correction writer and queued work',()=>{
 run('begin;'+seed+String.raw`
 create function pg_temp.reject_activity()returns trigger language plpgsql as $f$begin if new.action='corrected'then raise exception 'Scripted activity refusal'using errcode='22023';end if;return new;end $f$;
 create trigger fixture_agent_activity before insert on public.agent_activity for each row execute function pg_temp.reject_activity();
 do $t$declare f record;before_comments integer;before_jobs integer;begin
 select * into f from pg_temp.agent_fixture();select count(*)into before_comments from public.post_comments where post_id=f.p;select count(*)into before_jobs from public.jobs where post_id=f.p;
 begin perform public.agent_correct_meal(f.u,f.rw,f.p,'Must roll back');raise exception 'Late activity failure accepted';exception when invalid_parameter_value then if sqlerrm<>'Scripted activity refusal'then raise;end if;end;
 if(select count(*)from public.post_comments where post_id=f.p)<>before_comments or(select count(*)from public.jobs where post_id=f.p)<>before_jobs then raise exception 'Correction partially committed';end if;
 end $t$;rollback;`);
});
test('client roles cannot call agent service writers and rollback succeeds when no liveRO exists',()=>{
 run(`begin;do $t$begin if has_function_privilege('anon','public.agent_correct_meal(uuid,uuid,uuid,text)','execute')or has_function_privilege('authenticated','public.agent_correct_meal(uuid,uuid,uuid,text)','execute')then raise exception 'Client writer shortcut';end if;if exists(select 1 from public.agent_tokens where mode='read_only'and revoked_at is null)then raise exception 'Fixture requires no preexisting liveRO';end if;end $t$;${innerRollback}do $t$begin if exists(select 1 from information_schema.columns where table_schema='public'and table_name='agent_tokens'and column_name='mode')then raise exception 'Safe rollback did not drop mode';end if;end $t$;rollback;`);
});
test('actual rollback refuses a liveRO key and preserves mode and revocation state',()=>{
 const u=randomUUID(),token=randomUUID();run(`insert into auth.users(id)values('${u}');insert into public.agent_tokens(id,user_id,name,token_hash,token_last4,mode)values('${token}','${u}','Rollback fixture','${randomUUID()}','ro00','read_only');`);
 try{const r=run(rollback,false);assert.notEqual(r.status,0);assert.match(r.stderr,/Revoke live read-only keys before rollback/);assert.equal(run(`select mode||':'||(revoked_at is null)::text from public.agent_tokens where id='${token}';`).stdout.trim(),'read_only:true');}finally{run(`delete from auth.users where id='${u}';`);}
});
test('rollback waits for a pendingRO insert and refuses it after commit',async()=>{
 const u=randomUUID(),token=randomUUID();run(`insert into auth.users(id)values('${u}');`);local();const writer=spawn('psql',args(),{stdio:['pipe','pipe','pipe']}),writerDone=new Promise(resolve=>writer.once('close',resolve)),writerTimer=setTimeout(()=>writer.kill('SIGKILL'),8000);let release;let rolled;
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Pending insert did not start')),2000);writer.stdout.on('data',data=>{if(String(data).includes('RO_PENDING')){clearTimeout(timer);resolve();}});writer.once('error',reject);writer.stdin.write(`begin;insert into public.agent_tokens(id,user_id,name,token_hash,token_last4,mode)values('${token}','${u}','Pending RO','${randomUUID()}','ro00','read_only');select 'RO_PENDING';\n`);});
  const child=spawn('psql',args(),{stdio:['pipe','pipe','pipe']}),errors=[],timer=setTimeout(()=>child.kill('SIGKILL'),6000);child.stderr.on('data',x=>errors.push(x));rolled=new Promise(resolve=>child.once('close',code=>{clearTimeout(timer);resolve({code,error:Buffer.concat(errors).toString()});}));child.stdin.end("set application_name='mfa1187_rollback';"+rollback);
  let waited=false;for(let i=0;i<8;i++){if(run("select exists(select 1 from pg_stat_activity where application_name='mfa1187_rollback'and wait_event_type='Lock');").stdout.trim()==='t'){waited=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waited,true,'Actual rollback must wait on pending token insert');
  release=writerDone;writer.stdin.end('commit;\n');await release;const result=await rolled;assert.notEqual(result.code,0);assert.match(result.error,/Revoke live read-only keys before rollback/);assert.equal(run(`select mode from public.agent_tokens where id='${token}';`).stdout.trim(),'read_only');
 }finally{if(!release){if(writer.exitCode===null)writer.stdin.end('rollback;\n');await writerDone;}clearTimeout(writerTimer);if(rolled)await rolled;run(`delete from auth.users where id='${u}';`);}
});

test('real link expiry is30days, tokens have none, expired and revoked locked hits refuse401',()=>{
 const u=randomUUID(),live=randomUUID(),expired=randomUUID(),ordinary=randomUUID();
 run(`begin;insert into auth.users(id)values('${u}');
 insert into public.agent_tokens(id,user_id,name,token_hash,token_last4,mode,access_kind,created_at)values
 ('${live}','${u}','Live link','${randomUUID()}','link','read_only','link',now()),
 ('${expired}','${u}','Expired link','${randomUUID()}','old0','read_only','link',now()-interval '31 days'),
 ('${ordinary}','${u}','Old token','${randomUUID()}','tok0','read_only','token',now()-interval '1000 days');
 do $expiry_test$begin
 if not exists(select 1 from public.agent_tokens where id='${live}'and expires_at-created_at=interval '720 hours')then raise exception 'Link expiry differs from30days';end if;
 if exists(select 1 from public.agent_tokens where id='${ordinary}'and expires_at is not null)then raise exception 'Token acquired expiry';end if;
 if public.agent_hit('${ordinary}',60,1)is distinct from true then raise exception 'Old token refused';end if;
 begin perform public.agent_hit('${expired}',60,1);raise exception 'Expired link accepted';exception when sqlstate 'PT401' then null;end;
 update public.agent_tokens set revoked_at=now()where id='${live}';
 begin perform public.agent_hit('${live}',60,1);raise exception 'Revoked link accepted';exception when sqlstate 'PT401' then null;end;
 end $expiry_test$;rollback;`);
});
