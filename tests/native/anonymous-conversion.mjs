import test from 'node:test';import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';import {once} from 'node:events';
import {createClient} from '@supabase/supabase-js';
import {beginAnonymousJoin,completeJoinedPlaceholder} from '../../src/lib/auth/anonymous-join.ts';
import {recoverySession} from '../../src/lib/auth/recovery-session.ts';
import cleanup from '../../src/lib/worker/jobs/media_cleanup.ts';
const origin=process.env.NEXT_PUBLIC_SUPABASE_URL,mail=process.env.TEST_MAILPIT_URL;
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(mail).hostname,'127.0.0.1');assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
const client=key=>createClient(origin,key,{auth:{persistSession:false,autoRefreshToken:false}});
const admin=client(process.env.SUPABASE_SECRET_KEY),fresh=()=>client(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
const checked=r=>{if(r.error)throw Error(r.error.message);return r.data;};
const sql=s=>execFileSync('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',process.env.TEST_SQL_DATABASE_URL],{input:s,encoding:'utf8',timeout:10000});
async function emailLink(email,wantedType=null){
 for(let i=0;i<40;i++){
  const list=await(await fetch(mail+'/api/v1/messages')).json(),message=list.messages?.find(m=>m.To.some(t=>t.Address===email));
  if(message){const detail=await(await fetch(mail+'/api/v1/message/'+message.ID)).json(),link=(detail.HTML??detail.Text).match(/https?:[^"<>\s]+\/verify\?[^"<>\s]+/)?.[0]?.replaceAll('&amp;','&');assert.ok(link);const parsed=new URL(link);if(!wantedType||parsed.searchParams.get('type')===wantedType)return parsed;}
  await new Promise(r=>setTimeout(r,100));
 }throw Error('Native email confirmation absent');
}
test('native GoTrue conversion uses verified recovery for password without changing UID or private meal',async()=>{
 const db=fresh(),g=checked(await db.auth.signInAnonymously()).user,post=randomUUID(),email='native_guest_'+randomUUID()+'@example.com',handle='g_'+randomUUID().slice(0,8),password='Local-'+randomUUID()+'!';
 try{
  assert.equal(g.is_anonymous,true);
  checked(await admin.from('posts').insert({id:post,user_id:g.id,status:'ready'}));
  const pending=await beginAnonymousJoin(db,email,handle,process.env.APP_URL+'/auth/callback?flow=anonymous-join',g.id);assert.equal(pending.ok,true);
  assert.equal((await completeJoinedPlaceholder(admin,g.id,handle)).ok,false,'Unverified email cannot complete profile');
  const link=await emailLink(email),verified=await db.auth.verifyOtp({token_hash:link.searchParams.get('token'),type:link.searchParams.get('type')});
  checked(verified);assert.equal(verified.data.user.id,g.id);
  assert.equal((await completeJoinedPlaceholder(admin,g.id,handle)).ok,true);
  assert.equal(recoverySession(checked(await db.auth.getClaims()).claims),false,'Confirmation is not password recovery');
  const recoveryDb=createClient(origin,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false,flowType:'pkce'}});
  checked(await recoveryDb.auth.resetPasswordForEmail(email,{redirectTo:process.env.APP_URL+'/auth/password-reset'}));
  const recoveryLink=await emailLink(email,'recovery');
  const response=await fetch(recoveryLink,{redirect:'manual'});assert.equal(response.status,303);
  const callback=new URL(response.headers.get('location'));assert.equal(callback.pathname,'/auth/password-reset');assert.ok(callback.searchParams.get('code'));
  let recoveryEvent=false;const {data:{subscription}}=recoveryDb.auth.onAuthStateChange(event=>{if(event==='PASSWORD_RECOVERY')recoveryEvent=true;});
  const recovered=checked(await recoveryDb.auth.exchangeCodeForSession(callback.searchParams.get('code')));subscription.unsubscribe();assert.equal(recovered.user.id,g.id);assert.equal(recoveryEvent,true);
  assert.equal(recoverySession(checked(await recoveryDb.auth.getClaims()).claims),true,'Actual PKCE recovery claim admits existing action');
  const updated=checked(await recoveryDb.auth.updateUser({password}));assert.equal(updated.user.id,g.id);
  const signed=checked(await fresh().auth.signInWithPassword({email,password}));assert.equal(signed.user.id,g.id);assert.equal(signed.user.is_anonymous,false);
  const meal=checked(await admin.from('posts').select('user_id,visibility').eq('id',post).single());assert.deepEqual(meal,{user_id:g.id,visibility:'only_me'});
 }finally{checked(await admin.auth.admin.deleteUser(g.id));}
});
test('expired native guest deletion preserves queued cleanup which removes actual local stored media',async()=>{
 const db=fresh(),g=checked(await db.auth.signInAnonymously()).user,post=randomUUID(),key=g.id+'/'+post+'/0.jpg';
 try{
  checked(await admin.from('posts').insert({id:post,user_id:g.id,status:'ready'}));
  checked(await admin.storage.from('media').upload(key,Buffer.from('owned guest photo'),{contentType:'image/jpeg'}));
  sql(`update auth.users set created_at=now()-interval '8 days' where id='${g.id}';`);
  const count=checked(await admin.rpc('count_expired_anonymous_users'));assert.ok(Number(count)>=1);
  const receipt=checked(await admin.rpc('purge_expired_anonymous_users'));assert.equal(receipt.deletedUsers,1);
  const job=checked(await admin.from('jobs').select('*').eq('kind','media_cleanup').eq('payload->>owner_id',g.id).single());assert.equal(job.post_id,null);assert.equal(job.payload.deleted_post_id,post);
  await (typeof cleanup==='function'?cleanup:cleanup.default)(admin,job);
  assert.ok((await admin.storage.from('media').download(key)).error,'Photo was removed by actual cleanup path');
  assert.equal(checked(await admin.from('profiles').select('id').eq('id',g.id)).length,0);
 }finally{await admin.auth.admin.deleteUser(g.id);}
});

test('conversion holding the Auth identity lock wins against expiry without losing the private meal',async()=>{
 const db=fresh(),g=checked(await db.auth.signInAnonymously()).user,post=randomUUID();
 let transaction;
 try{
  checked(await admin.from('posts').insert({id:post,user_id:g.id,status:'ready'}));
  sql(`update auth.users set created_at=now()-interval '8 days' where id='${g.id}';`);
  transaction=spawn('/usr/pgsql-17/bin/psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',process.env.TEST_SQL_DATABASE_URL],{stdio:['pipe','pipe','pipe']});
  const lines=createInterface({input:transaction.stdout});
  const ready=new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('Identity lock not acquired')),5000);
   lines.on('line',line=>{if(line==='LOCKED'){clearTimeout(timer);resolve();}});
   transaction.on('exit',code=>{clearTimeout(timer);if(code)reject(Error('Identity transaction failed'));});
  });
  transaction.stdin.write(`begin;update auth.users set is_anonymous=false,email_confirmed_at=now() where id='${g.id}';select 'LOCKED';`+String.fromCharCode(10));
  await ready;
  const result=checked(await admin.rpc('purge_expired_anonymous_users'));assert.equal(result.deletedUsers,0);
  transaction.stdin.end('commit;'+String.fromCharCode(10));await once(transaction,'exit');
  assert.equal(checked(await admin.auth.admin.getUserById(g.id)).user.is_anonymous,false);
  assert.equal(checked(await admin.from('posts').select('user_id').eq('id',post).single()).user_id,g.id);
  assert.equal(checked(await admin.rpc('purge_expired_anonymous_users')).deletedUsers,0);
 }finally{
  if(transaction&&transaction.exitCode===null){transaction.kill('SIGTERM');await once(transaction,'exit');}
  await admin.auth.admin.deleteUser(g.id);
 }
});
