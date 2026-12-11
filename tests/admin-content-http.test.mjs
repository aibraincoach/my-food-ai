import {adminHttpRequestUrl} from './fixtures/admin-http-rsc-url.mjs';
import {adminPageResponseFacts} from './fixtures/admin-http-response-facts.mjs';
import {withAdminHttpCleanup,adminHttpCleanupSql} from './fixtures/admin-content-http-cleanup.mjs';
// AUTHORED UNRUN: real local app + GoTrue password sessions, no model/provider.
import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';import{spawnSync}from'node:child_process';import{createClient}from'@supabase/supabase-js';import{createServerClient}from'@supabase/ssr';import{abortSignals}from'../src/lib/cancellation.ts';
test('actual local owner/admin/user sessions, HTTP/RSC denial, grant/remove next-request effects and audit fail-closed',{timeout:120000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');for(const key of['APP_URL','NEXT_PUBLIC_SUPABASE_URL','TEST_SQL_DATABASE_URL'])assert.ok(process.env[key]&&['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[key]).hostname),'Explicit owned loopback stack required');
 const base=process.env.APP_URL,store=process.env.NEXT_PUBLIC_SUPABASE_URL,scope=abortSignals.scope([],90000),secret=process.env.SUPABASE_SECRET_KEY,anon=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
 const transport=(input,init)=>fetch(input,{...init,signal:scope.signal});const service=createClient(store,secret,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:transport}});
 const sql=input=>{const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',process.env.TEST_SQL_DATABASE_URL],{input:"set statement_timeout='5s';set lock_timeout='1s';"+input,encoding:'utf8',timeout:8000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'3'}});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const login=async(email,password)=>{let cookies=[];const client=createServerClient(store,anon,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:transport},cookies:{getAll:()=>cookies,setAll:values=>{for(const c of values)cookies=[...cookies.filter(old=>old.name!==c.name),c];}}});const{data,error}=await client.auth.signInWithPassword({email,password});assert.ifError(error);assert.ok(data.user&&data.session);return{id:data.user.id,cookie:cookies.map(c=>c.name+'='+c.value).join('; ')};};
 const first=await login(process.env.TEST_USER_EMAIL,process.env.TEST_USER_PASSWORD),second=await login(process.env.TEST_USER2_EMAIL,process.env.TEST_USER2_PASSWORD);
 assert.notEqual(first.id,second.id);const prior=JSON.parse(sql(`select jsonb_object_agg(id,role)from public.profiles where id in('${first.id}','${second.id}');`));assert.equal(sql("select count(*)from public.profiles where role='owner';"),'0','Do not adopt an existing owner');assert.ok(['user','admin'].includes(prior[first.id])&&['user','admin'].includes(prior[second.id]));
 const nonce=randomUUID().replaceAll('-',''),email=`admin1369-${nonce}@example.invalid`,password=randomUUID()+'!fixture',post=randomUUID(),media=randomUUID(),marker='PRIVATE_ADMIN_1369_'+nonce,fn='admin1369_reject_'+nonce,trigger='admin1369_reject_'+nonce;
 const start=Number(sql('select coalesce(max(id),0)from public.admin_content_audit;'));let third=null,deleted=false,installed=false,uploaded=false;const object=second.id+'/'+post+'/0.jpg',png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1cAAAAASUVORK5CYII=','base64');
 const request=async(path,actor,options={})=>{const headers={...(actor?{cookie:actor.cookie}:{}),...(options.headers??{})};return fetch(await adminHttpRequestUrl(base,path,headers),{redirect:'manual',...options,headers,signal:scope.signal});};
 const denial=async response=>{assert.equal(response.status,404);assert.equal(await response.text(),'Not found');assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow');assert.equal(response.headers.get('content-type'),'text/plain; charset=utf-8');};
 const mutate=(actor,grant,target=second.id)=>request('/api/admin/access/'+target,actor,{method:'POST',headers:{origin:new URL(base).origin,'content-type':'application/json'},body:JSON.stringify({grant})});
 await withAdminHttpCleanup(async()=>{
  const made=await service.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(made.error);third={id:made.data.user.id};const added=await service.from('profiles').insert({id:third.id,handle:'admin1369_'+nonce,role:'admin'});assert.ifError(added.error);third=await login(email,password);
  sql(`update public.profiles set role=case when id='${first.id}'then 'owner'else 'user'end where id in('${first.id}','${second.id}');insert into public.posts(id,user_id,caption,status,visibility)values('${post}','${second.id}','${marker}','ready','only_me');`);
  const photo=await service.storage.from('media').upload(object,png,{contentType:'image/png',upsert:false});assert.ifError(photo.error);uploaded=true;sql(`insert into public.post_media(id,post_id,storage_path,position,width,height,kind)values('${media}','${post}','${object}',0,1,1,'photo');`);
  const paths=['/admin','/admin/people','/admin/people/'+second.id,'/admin/posts/'+post,'/admin/freeze-reports','/api/admin/people/'+second.id+'/meals','/api/admin/people/'+second.id+'/feed','/api/admin/meals/'+post,'/api/admin/meals/'+post+'/comments','/api/admin/reports','/api/admin/audit','/api/admin/meals/'+post+'/photos/'+media];
  for(const path of paths){await denial(await request(path,null,{headers:{'x-owner':'true','x-admin-role':'owner'}}));await denial(await request(path,second));}
  for(const headers of[{RSC:'1'},{RSC:'1','Next-Router-Prefetch':'1'}])await denial(await request('/admin/people/'+second.id,second,{headers}));
  const photoBefore=Number(sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`)),image=await request('/api/admin/meals/'+post+'/photos/'+media,third);assert.equal(image.status,200);assert.equal(image.headers.get('cache-control'),'private, no-store');assert.equal(image.headers.get('location'),null);assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);assert.equal(Number(sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`)),photoBefore+1);
  const auditBefore=Number(sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`));
  const meal=await request('/api/admin/meals/'+post,third);assert.equal(meal.status,200);assert.equal((await meal.json()).posts[0].caption,marker);assert.equal(Number(sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`)),auditBefore+1);
  const page=await request('/admin/people/'+second.id,third,{headers:{RSC:'1','Next-Router-Prefetch':'1'}});if(page.status!==200)console.error('ADMIN_RSC_RESPONSE '+JSON.stringify(adminPageResponseFacts(page,base,'/admin/people/'+second.id)));assert.equal(page.status,200);await page.text();assert.equal(Number(sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`)),auditBefore+2,'One row for each RSC/API view');
  await denial(await mutate(third,true));await denial(await mutate(first,false,first.id));
  assert.equal((await mutate(first,true)).status,200);assert.equal(sql(`select role from public.profiles where id='${second.id}';`),'admin');assert.equal((await request('/api/admin/meals/'+post,second)).status,200);
  assert.equal((await mutate(first,false)).status,200);assert.equal(sql(`select role from public.profiles where id='${second.id}';`),'user');await denial(await request('/api/admin/meals/'+post,second));await denial(await request('/admin/people/'+second.id,second,{headers:{RSC:'1'}}));
  assert.equal((await request('/api/admin/audit',first)).status,200);await denial(await request('/api/admin/audit',third));
  sql(`create function public.${fn}()returns trigger language plpgsql as $$begin raise exception 'AUDIT_FIXTURE_REFUSAL';end$$;create trigger ${trigger} before insert on public.admin_content_audit for each row when(new.actor_id in('${first.id}'::uuid,'${third.id}'::uuid))execute function public.${fn}();`);installed=true;
  await denial(await request('/api/admin/meals/'+post,third));await denial(await mutate(first,true));assert.equal(sql(`select role from public.profiles where id='${second.id}';`),'user','Unaudited grant rolled back');
  sql(`drop trigger ${trigger} on public.admin_content_audit;drop function public.${fn}();`);installed=false;
  const auditCount=sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`);const gone=await service.auth.admin.deleteUser(third.id);assert.ifError(gone.error);deleted=true;assert.equal(sql(`select count(*)from public.admin_content_audit where actor_id='${third.id}';`),auditCount,'Deleted account audit survives');await denial(await request('/api/admin/meals/'+post,third));await denial(await request('/admin/people/'+second.id,third,{headers:{RSC:'1'}}));
 },[
 ['scope',async()=>{scope.abort();scope.dispose();}],
 ['database',async()=>{
  const removeHook=installed?`drop trigger ${trigger} on public.admin_content_audit;drop function public.${fn}();`:'';
  sql(adminHttpCleanupSql({removeHook,post,second,first,prior,start,third}));
 }],
 ['storage',async()=>{
  if(uploaded){const cleanupScope=abortSignals.scope([],5000);try{const cleanup=createClient(store,secret,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:cleanupScope.signal})}});const gone=await cleanup.storage.from('media').remove([object]);assert.ifError(gone.error);}finally{cleanupScope.abort();cleanupScope.dispose();}}
 }],
 ['account',async()=>{
  if(third&&!deleted){const cleanupScope=abortSignals.scope([],5000);try{const cleanup=createClient(store,secret,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(input,init)=>fetch(input,{...init,signal:cleanupScope.signal})}});const gone=await cleanup.auth.admin.deleteUser(third.id);assert.ifError(gone.error);}finally{cleanupScope.abort();cleanupScope.dispose();}}
 }],
 ['restoration-verification',async()=>{
  const restored=JSON.parse(sql(`select jsonb_build_object('postAbsent',not exists(select 1 from public.posts where id='${post}'),'ownerRole',(select role from public.profiles where id='${first.id}'),'userRole',(select role from public.profiles where id='${second.id}'),'freshAccountAbsent',${third?"not exists(select 1 from auth.users where id='"+third.id+"')":"true"});`));assert.deepEqual(restored,{postAbsent:true,ownerRole:prior[first.id],userRole:prior[second.id],freshAccountAbsent:true});
 }],
 ]);
});
