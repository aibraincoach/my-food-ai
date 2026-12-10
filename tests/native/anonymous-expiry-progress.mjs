import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
const url=new URL(process.env.TEST_SQL_DATABASE_URL);
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
assert.equal(url.pathname,'/postgres');assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
const args=['-XqAt','-v','ON_ERROR_STOP=1','--dbname',url.toString()];
const sql=s=>execFileSync('/usr/pgsql-17/bin/psql',args,{input:s,encoding:'utf8',timeout:6000});
const purge=()=>JSON.parse(sql("begin;set local lock_timeout='300ms';set local statement_timeout='3s';select public.purge_expired_anonymous_users();commit;").trim());
async function hold(statement){
 const child=spawn('/usr/pgsql-17/bin/psql',args,{stdio:['pipe','pipe','pipe']});
 const lines=createInterface({input:child.stdout});
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error('Fixture lock not acquired')),3000);
  lines.on('line',line=>{if(line==='LOCKED'){clearTimeout(timer);resolve();}});
  child.on('exit',()=>{clearTimeout(timer);reject(Error('Fixture holder exited'));});
  child.stdin.write(`begin;${statement};select 'LOCKED';\n`);
 });
 return async()=>{if(child.exitCode===null){child.stdin.end('rollback;\n');await once(child,'exit');}};
}
const quoted=ids=>ids.map(id=>`'${id}'`).join(',');
function fixture(n){
 const ids=Array.from({length:n},()=>randomUUID());
 // Each control starts from a known cursor; successive purge calls retain it.
 sql("update public.anonymous_expiry_scan set last_created_at='-infinity',last_id='00000000-0000-0000-0000-000000000000' where singleton;");
 sql(`insert into auth.users(id,is_anonymous,created_at)values ${ids.map((id,i)=>`('${id}',true,now()-interval '30 days'+interval '${i} seconds')`).join(',')};`);
 return ids;
}
function clean(ids){sql(`delete from public.jobs where payload->>'owner_id' in(${quoted(ids)});delete from auth.users where id in(${quoted(ids)});`);}
for(const kind of ['profile','job','identity'])test(`expiry passes ten busy ${kind} rows, then revisits them after release`,async()=>{
 const ids=fixture(11),busy=ids.slice(0,10),ready=ids[10];let release;
 try{
  let query;
  if(kind==='profile')query=`select id from public.profiles where id in(${quoted(busy)}) for update`;
  else if(kind==='identity')query=`select id from auth.users where id in(${quoted(busy)}) for update`;
  else{
   sql(`insert into public.posts(id,user_id)values ${busy.map(id=>`('${randomUUID()}','${id}')`).join(',')};insert into public.jobs(post_id,kind)select id,'analyze' from public.posts where user_id in(${quoted(busy)});`);
   query=`select id from public.jobs where post_id in(select id from public.posts where user_id in(${quoted(busy)})) for update`;
  }
  release=await hold(query);
  const receipt=purge();
  assert.equal(receipt.deletedUsers,1);assert.equal(receipt.inspected,11);
  assert.equal(receipt[{profile:'skippedProfile',job:'skippedJobs',identity:'skippedIdentity'}[kind]],10);
  assert.equal(sql(`select count(*) from auth.users where id='${ready}';`).trim(),'0');
  assert.equal(sql(`select count(*) from auth.users where id in(${quoted(busy)});`).trim(),'10');
  await release();release=null;
  assert.equal(purge().deletedUsers,10);
 }finally{if(release)await release();clean(ids);}
});
test('persisted scan cap moves beyond one hundred busy accounts on the next invocation',async()=>{
 const ids=fixture(101);let release;
 try{
  release=await hold(`select id from public.profiles where id in(${quoted(ids.slice(0,100))}) for update`);
  const first=purge();assert.equal(first.deletedUsers,0);assert.equal(first.inspected,100);assert.equal(first.skippedProfile,100);
  const second=purge();assert.equal(second.deletedUsers,1);assert.ok(second.inspected<=100);
  assert.equal(sql(`select count(*) from auth.users where id='${ids[100]}';`).trim(),'0');
 }finally{if(release)await release();clean(ids);}
});
test('one invocation deletes at most ten and clients cannot read or change the cursor',()=>{
 const ids=fixture(21);
 try{
  assert.equal(purge().deletedUsers,10);assert.equal(purge().deletedUsers,10);assert.equal(purge().deletedUsers,1);
  assert.equal(sql("select has_table_privilege('anon','public.anonymous_expiry_scan','select') or has_table_privilege('authenticated','public.anonymous_expiry_scan','update') or has_table_privilege('service_role','public.anonymous_expiry_scan','update');").trim(),'f');
 }finally{clean(ids);}
});

test('concurrent invocation refuses a busy cursor without waiting or claiming a zero population',async()=>{
 let release;
 try{
  release=await hold('select singleton from public.anonymous_expiry_scan for update');
  const receipt=purge();assert.equal(receipt.busy,true);assert.equal(receipt.deletedUsers,0);assert.equal(receipt.eligibleBefore,null);
 }finally{if(release)await release();}
});
