// #1898: an owner connection ends 30 days after it is made; older owner keys are revoked. Needs the test stack.
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {spawnSync} from 'node:child_process';
const url=process.env.TEST_SQL_DATABASE_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
const run=(input,ok=true)=>{const r=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:30000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null'}});assert.ifError(r.error);if(ok)assert.equal(r.status,0,r.stderr);return r;};
// The files hold their own begin and commit; inside one outer transaction nothing stays behind.
const file=path=>readFileSync(new URL('../../supabase/'+path,import.meta.url),'utf8').replace(/^(begin|commit);$/gm,'');
const up=file('migrations/0211_owner_key_expiry.sql'),down=file('rollbacks/0211_owner_key_expiry.down.sql');
const user='99999999-0000-4000-8000-000000001898';
const make=(kind,mode='read_only',extra='',value='')=>`insert into public.agent_tokens(user_id,name,token_hash,token_last4,mode,access_kind${extra})values('${user}','${kind} key',encode(gen_random_bytes(32),'hex'),'aaaa','${mode}','${kind}'${value});`;
const rows="select access_kind||' '||coalesce(((extract(epoch from expires_at-created_at)/3600)::int)::text,'none')||' '||(revoked_at is not null) from public.agent_tokens where user_id='"+user+"' order by access_kind,created_at;";
const start=`begin;insert into auth.users(id)values('${user}');`;
test('a new owner key gets 30 days whatever the writer asks for; links and personal keys are as before',()=>{
 const out=run(start+make('owner','read_only',',expires_at',",now()+interval '900 days'")+make('link')+make('token')+rows+'rollback;').stdout.trim().split('\n');
 assert.deepEqual(out,['link 720 false','owner 720 false','token none false']);
});
test('an owner key cannot have its end date removed or moved, or be made read-write',()=>{
 for(const change of['set expires_at=null',"set expires_at=created_at+interval '90 days'","set mode='read_write'"])
  assert.match(run(start+make('owner')+`update public.agent_tokens ${change} where user_id='${user}';rollback;`,false).stderr,/agent_token_expiry_kind/);
});
test('applying it revokes owner keys made before; undoing it never makes a 30-day key permanent',()=>{
 const out=run(start+down+make('owner')+make('token')+rows+up+rows+make('owner')+down+rows+up+'rollback;').stdout.trim().split('\n');
 assert.deepEqual(out,['owner none false','token none false','owner 720 true','token none false','owner none true','owner none true','token none false']);
});
test('the owner tools accept a key until its end date and refuse it after',()=>{
 const use=age=>run(start+`update public.profiles set role='owner' where id='${user}';insert into public.profiles(id,handle,role)values('${user}','owner1898','owner')on conflict(id)do update set role='owner';`+make('owner','read_only',',created_at',`,now()-interval '${age}'`)
  +`select public.owner_mcp_set_context('${user}',(select id from public.agent_tokens where user_id='${user}'),'overview');select public.admin_record_open('${user}',null,'overview',null,null);select 'opened '||count(*) from public.admin_content_audit where actor_id='${user}' and actor_kind='agent';rollback;`,false);
 const live=use('29 days');assert.equal(live.status,0,live.stderr);assert.match(live.stdout,/opened 1/);
 const ended=use('31 days');assert.notEqual(ended.status,0);assert.match(ended.stderr,/Unavailable/);
});
