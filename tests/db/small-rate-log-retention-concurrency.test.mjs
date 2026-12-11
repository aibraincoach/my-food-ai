// AUTHORED UNRUN: two owned psql sessions, no app/Auth/provider requests.
import test from 'node:test';import assert from 'node:assert/strict';import {spawn,spawnSync}from'node:child_process';import{once}from'node:events';
test('locked expired bucket is skipped while concurrent active-cap reads remain intact',{timeout:15000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');const url=process.env.SUPABASE_DB_URL;assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname));
 const key='15671567-0000-4000-8000-000000000001',token='15671567-0000-4000-8000-000000000002';
 const sql=input=>{const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url],{input:"set statement_timeout='2s';set lock_timeout='1s';"+input,encoding:'utf8',timeout:3000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 let created=false,child;
 try{
  sql(`begin;insert into auth.users(id,email)values('${key}','retention-concurrency@example.invalid');insert into public.profiles(id,handle)values('${key}','retention_concurrency_1567');insert into public.agent_tokens(id,user_id,name,token_hash,token_last4)values('${token}','${key}','owned','retention_concurrency_1567','1567');insert into public.agent_token_hits values('${token}','1900-01-01T00:00:00Z',1),('${token}',date_trunc('minute',now()),60);commit;`);created=true;
  child=spawn('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url],{stdio:['pipe','pipe','pipe']});
  const closed=once(child,'close');let output='',timer;
  try{
   const locked=new Promise((resolve,reject)=>{timer=setTimeout(()=>reject(Error('LOCK_ACK_TIMEOUT')),3000);child.once('error',reject);child.stdout.on('data',buf=>{output=(output+buf.toString()).slice(-256);if(output.includes('LOCKED'))resolve();});});
   child.stdin.write(`begin;set local idle_in_transaction_session_timeout='5s';set local statement_timeout='2s';select 1 from public.agent_token_hits where token_id='${token}'and minute<now()-interval '1 day'for update;select 'LOCKED';\n`);await locked;clearTimeout(timer);
   const result=sql(`begin;set local role service_role;select public.retention_small_rate_logs_batch(1000);reset role;select hits from public.agent_token_hits where token_id='${token}'and minute>=now()-interval '1 day';select count(*)from public.agent_token_hits where token_id='${token}'and minute<now()-interval '1 day';rollback;`);
   const lines=result.split('\n');assert.equal(lines.at(-2),'60');assert.equal(lines.at(-1),'1','locked expired row stays until its transaction ends');
   child.stdin.end('rollback;\n');await closed;
   sql(`begin;select public.retention_small_rate_logs_batch(1000);do $$begin if exists(select 1 from public.agent_token_hits where token_id='${token}'and minute<now()-interval '1 day')then raise exception 'unlocked expired row retained';end if;end$$;rollback;`);
  }finally{clearTimeout(timer);if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([closed,new Promise(resolve=>setTimeout(resolve,500))]);if(child.exitCode===null){child.kill('SIGKILL');await closed;}}}
 }finally{if(created){sql(`delete from auth.users where id='${key}';`);assert.equal(sql(`select count(*)from auth.users where id='${key}';`),'0');}}
});
