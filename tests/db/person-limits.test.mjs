// #1962 #1860 #1855 #148 #149, on the disposable stack.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const url=process.env.SUPABASE_DB_URL;
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.equal(new URL(url).hostname,'127.0.0.1');
function psql(sql){return new Promise(resolve=>{const child=spawn('psql',[url,'-XAtq','-v','ON_ERROR_STOP=1'],{stdio:['pipe','pipe','pipe']});let out='',err='';
 child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>err+=d);child.on('close',status=>resolve({status,out:out.trim(),err}));child.stdin.end(sql);});}
async function ok(sql){const r=await psql(sql);assert.equal(r.status,0,r.err);return r.out;}
async function person(run,anonymous=false){const id=crypto.randomUUID();await ok(`insert into auth.users(id,is_anonymous)values('${id}',${anonymous})`);
 try{return await run(id);}finally{await ok(`delete from auth.users where id='${id}'`);}}
const token=(id,extra='')=>`insert into public.agent_tokens(user_id,name,mode,access_kind,token_hash,token_last4${extra?',revoked_at':''})values('${id}','t','read_only','token',gen_random_uuid()::text,'0000'${extra});`;
const device=(id,n,at='now()')=>`insert into public.push_subscriptions(user_id,endpoint,keys,created_at)values('${id}','https://push.example/${id}/${n}','{}',${at});`;

test('each limit, old and new, stops exactly where it should',()=>person(async id=>{
 for(const [route,limit] of Object.entries({label:30,transcribe:60,fdc_search:300,fdc_barcode:120,post:40,correct:100,drink_identify:120,social_write:100,search:120,sign_upload:60,agent_connection:10,upload_failure:30}))
  assert.equal(await ok(`select count(*)filter(where public.user_hit('${id}','${route}'))from generate_series(1,${limit+1})`),String(limit),route);
 assert.equal(await ok(`select bool_and(public.user_hit('${id}',r))from unnest(array['model','cancel'])r,generate_series(1,200)`),'t');
}));
test('a guest gets none of the new calls and keeps the old ones',()=>person(async id=>{
 for(const route of ['search','sign_upload','agent_connection','upload_failure'])assert.equal(await ok(`select public.user_hit('${id}','${route}')`),'f',route);
 assert.equal(await ok(`select public.user_hit('${id}','post')`),'t');
},true));
test('ten live agent connections, and ended or expired ones do not count',()=>person(async id=>{
 await ok(Array.from({length:9},()=>token(id)).join('')+token(id,',now()')+token(id,',now()')
  +`insert into public.agent_tokens(user_id,name,mode,access_kind,token_hash,token_last4,created_at)values('${id}','old','read_only','link',gen_random_uuid()::text,'0000',now()-interval '60 days');`);
 const two=await Promise.all([psql(token(id)),psql(token(id))]);
 assert.deepEqual(two.map(r=>r.status===0).sort(),[false,true]);assert.match(two.find(r=>r.status!==0).err,/Too many live connections/);
 assert.equal(await ok(`select count(*)from public.agent_tokens where user_id='${id}' and revoked_at is null and(expires_at is null or expires_at>now())`),'10');
 await ok(`update public.agent_tokens set revoked_at=now()where id=(select id from public.agent_tokens where user_id='${id}' and revoked_at is null and expires_at is null limit 1)`);
 await ok(token(id));
}));
test('an 11th device replaces the oldest, for that person only',()=>person(id=>person(async other=>{
 for(const who of [id,other])await ok(Array.from({length:10},(_,n)=>device(who,n,`now()-interval '${20-n} days'`)).join(''));
 const names=who=>ok(`select string_agg(split_part(endpoint,'/',5),',' order by created_at)from public.push_subscriptions where user_id='${who}'`);
 // The app's own registration call, on a device it already has: refreshed, nothing removed.
 await ok(device(id,0).replace(/;$/,' on conflict(endpoint)do update set user_id=excluded.user_id,created_at=excluded.created_at;'));
 assert.equal(await names(id),'1,2,3,4,5,6,7,8,9,0');
 // A direct insert by the signed-in person goes through the same limit.
 await ok(`begin;set local role authenticated;select set_config('request.jwt.claim.sub','${id}',true),set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',true);${device(id,10,"now()+interval '1 second'")}commit;`);
 assert.equal(await names(id),'2,3,4,5,6,7,8,9,0,10');
 assert.deepEqual((await Promise.all([psql(device(id,11)),psql(device(id,12))])).map(r=>r.status),[0,0]);
 assert.equal(await ok(`select count(*)from public.push_subscriptions where user_id='${id}'`),'10');
 assert.equal(await names(other),'0,1,2,3,4,5,6,7,8,9');
})));
test('thirty failure reports an hour, only as yourself',()=>person(id=>person(async other=>{
 const as=sql=>`begin;set local role authenticated;select set_config('request.jwt.claim.sub','${id}',true),set_config('request.jwt.claims','{"sub":"${id}","role":"authenticated"}',true);${sql}commit;`;
 const report=who=>`insert into public.upload_failures(user_id,kind,stage)values('${who}','attachment','sign');`;
 await ok(as(report(id).repeat(30)));
 const over=await psql(as(report(id)));assert.notEqual(over.status,0);assert.match(over.err,/Report rate limited/);
 const foreign=await psql(as(report(other)));assert.notEqual(foreign.status,0);
 assert.equal(await ok(`select count(*)from public.user_call_hits where user_id='${other}'`),'0');
})));
test('clients cannot run the new functions, and the photo bucket stops at 20 MiB',async()=>{
 assert.equal(await ok(`select count(*)from unnest(array['anon','authenticated'])r,unnest(array['agent_tokens_live_limit()','push_subscriptions_keep_ten()','upload_failures_limit()','user_hit(uuid,text)'])f where has_function_privilege(r,'public.'||f,'execute')`),'0');
 assert.equal(await ok(`select file_size_limit from storage.buckets where id='media'`),'20971520');
});
