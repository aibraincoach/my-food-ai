import test from 'node:test';import assert from 'node:assert/strict';
import {randomUUID}from'node:crypto';import{execFileSync,spawn}from'node:child_process';import{createInterface}from'node:readline';import{once}from'node:events';
const url=new URL(process.env.TEST_SQL_DATABASE_URL);assert.ok(['127.0.0.1','localhost'].includes(url.hostname));assert.ok(['/postgres','/mfa_anonymous_profile_1583'].includes(url.pathname));assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
const args=['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url.toString()];
const sql=s=>execFileSync('/usr/pgsql-17/bin/psql',args,{input:s,encoding:'utf8',timeout:5000});
test('expiry skips a held profile and releases Auth identity for subsequent conversion',async()=>{
 const id=randomUUID(),post=randomUUID();let holder;
 try{
  sql(`insert into auth.users(id,is_anonymous,created_at)values('${id}',true,now()-interval '8 days');insert into public.posts(id,user_id)values('${post}','${id}');`);
  holder=spawn('/usr/pgsql-17/bin/psql',args,{stdio:['pipe','pipe','pipe']});
  const lines=createInterface({input:holder.stdout});
  const locked=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Profile lock not acquired')),3000);
   lines.on('line',line=>{if(line==='LOCKED'){clearTimeout(timer);resolve();}});
   holder.on('exit',code=>{clearTimeout(timer);if(code)reject(Error('Profile holder failed'));});
  });
  holder.stdin.write(`begin;select id from public.profiles where id='${id}' for update;select 'LOCKED';`+String.fromCharCode(10));await locked;
  const receipt=JSON.parse(sql("begin;set local statement_timeout='1s';select public.purge_expired_anonymous_users();commit;").trim());
  assert.equal(receipt.deletedUsers,0);assert.equal(sql(`select count(*) from public.posts where id='${post}';`).trim(),'1');
  sql(`begin;set local lock_timeout='300ms';update auth.users set is_anonymous=false,email_confirmed_at=now() where id='${id}';commit;`);
  assert.equal(sql(`select is_anonymous from auth.users where id='${id}';`).trim(),'f');
 }finally{
  if(holder?.exitCode===null){holder.stdin.end('rollback;'+String.fromCharCode(10));await once(holder,'exit');}
  sql(`delete from auth.users where id='${id}';`);
 }
});
