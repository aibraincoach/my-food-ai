// Disposable local Auth + actual app/Storage only; benign tiny originals.
import sharp from 'sharp';import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID,createHash}from'node:crypto';import{spawnSync}from'node:child_process';import{createClient}from'@supabase/supabase-js';import{createServerClient}from'@supabase/ssr';import{abortSignals}from'../src/lib/cancellation.ts';
test('live owner original receipt/release/replacement/remove and outsider HTTP hold',{timeout:90000},async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');for(const key of['APP_URL','NEXT_PUBLIC_SUPABASE_URL','TEST_SQL_DATABASE_URL'])assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[key]).hostname));
 const base=process.env.APP_URL,origin=new URL(base).origin,scope=abortSignals.scope([],75000),ids=[],post=randomUUID(),media=randomUUID();let object=null;
 const service=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(url,init)=>fetch(url,{...init,signal:scope.signal})}});
 const sql=text=>{const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1','--dbname',process.env.TEST_SQL_DATABASE_URL],{input:"set statement_timeout='5s';set lock_timeout='1s';"+text,encoding:'utf8',timeout:8000,env:{PATH:process.env.PATH,PGPASSFILE:'/dev/null',PGCONNECT_TIMEOUT:'3'}});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const account=async role=>{const email=`screen-${randomUUID()}@example.invalid`,password=randomUUID()+'!Fixture';const made=await service.auth.admin.createUser({email,password,email_confirm:true});assert.ifError(made.error);const id=made.data.user.id;ids.push(id);const profile=await service.from('profiles').insert({id,handle:'screen_'+id.replaceAll('-',''),role:'user'});assert.ifError(profile.error);if(role!=='user')sql(`update public.profiles set role='${role}'where id='${id}';`);let cookies=[];const c=createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(url,init)=>fetch(url,{...init,signal:scope.signal})},cookies:{getAll:()=>cookies,setAll:values=>{for(const v of values)cookies=[...cookies.filter(old=>old.name!==v.name),v];}}});const signed=await c.auth.signInWithPassword({email,password});assert.ifError(signed.error);assert.equal(signed.data.user.id,id);return{id,cookie:cookies.map(c=>c.name+'='+c.value).join('; ')};};
 const get=(path,actor,options={})=>fetch(base+path,{redirect:'manual',...options,headers:{...(actor?{cookie:actor.cookie}:{}),...(options.headers??{})},signal:scope.signal});
 const imagePath=`/api/admin/meals/${post}/photos/${media}`,decisionPath=imagePath+'/screening';
 const decision=(actor,inspectionId,action)=>get(decisionPath,actor,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({inspectionId,action})});
 const inspect=async(owner,expected)=>{const response=await get(imagePath,owner);assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');const bytes=Buffer.from(await response.arrayBuffer());assert.deepEqual(bytes,expected);assert.equal(response.headers.get('x-mfa-photo-sha256'),createHash('sha256').update(bytes).digest('hex'));const receipt=response.headers.get('x-mfa-photo-inspection');assert.match(receipt,/^[0-9a-f-]{36}$/);return receipt;};
 // Generated normalized JPEG; no photographed person, sensitive material or external provider.
 const jpeg=await sharp({create:{width:2,height:2,channels:3,background:'#6a3'}}).jpeg().toBuffer();
 assert.equal(sql("select count(*)from public.profiles where role='owner';"),'0','Never adopt an existing owner');
 try{
  const owner=await account('owner'),poster=await account('user'),admin=await account('admin');object=`${poster.id}/${post}/0.jpg`;
  sql(`insert into public.posts(id,user_id,status,visibility)values('${post}','${poster.id}','ready','everyone');`);
  const upload=await service.storage.from('media').upload(object,jpeg,{contentType:'image/jpeg',upsert:false});assert.ifError(upload.error);
  sql(`insert into public.post_media(id,post_id,storage_path,position,width,height,kind)values('${media}','${post}','${object}',0,1,1,'photo');`);
  const secret=sql(`select photo_secret from public.post_media where id='${media}';`),publicPath=`/p/${media}_${secret}_v2_640.webp`;
  assert.equal((await get(publicPath)).status,404);assert.equal((await get(imagePath,admin)).status,404);
  const held=await get(`/api/admin/meals/${post}`,owner);assert.equal(held.status,200);assert.equal((await held.json()).posts[0].screening.held,true);
  const first=await inspect(owner,jpeg);assert.equal((await decision(admin,first,'release')).status,404);
  assert.equal((await decision(owner,first,'release')).status,200);
  const publicPhoto=await get(publicPath);assert.equal(publicPhoto.status,200);assert.match(publicPhoto.headers.get('cache-control'),/no-store/);await publicPhoto.arrayBuffer();
  const adminPhoto=await get(imagePath,admin);assert.equal(adminPhoto.status,200);assert.equal(adminPhoto.headers.get('x-mfa-photo-inspection'),null);assert.deepEqual(Buffer.from(await adminPhoto.arrayBuffer()),jpeg);
  // Even a same-byte replacement is a new generation; a saved receipt cannot
  // approve that replacement. These are real local Storage metadata events.
  const replaced=await service.storage.from('media').upload(object,jpeg,{contentType:'image/jpeg',upsert:true});assert.ifError(replaced.error);
  assert.equal((await get(publicPath)).status,404);assert.equal((await decision(owner,first,'release')).status,404);
  const second=await inspect(owner,jpeg);assert.notEqual(second,first);assert.equal((await decision(owner,second,'release')).status,200);
  const removal=await inspect(owner,jpeg);assert.equal((await decision(owner,removal,'remove')).status,200);
  assert.equal((await get(publicPath)).status,404);assert.equal(sql(`select deleted_at is not null from public.posts where id='${post}';`),'t');
  assert.equal(sql(`select count(*)from public.photo_screen_decisions where post_id='${post}'and action='release';`),'2');assert.equal(sql(`select count(*)from public.photo_screen_decisions where post_id='${post}'and action='remove';`),'1');
 }finally{
  // Independent cleanup attempts every owned resource, even if another fails.
  scope.abort();scope.dispose();const failures=[];
  try{sql(`delete from public.photo_screen_decisions where post_id='${post}';delete from public.photo_screen_inspections where post_id='${post}';delete from public.admin_content_audit where object_id='${post}'${ids.length?' or actor_id in('+ids.map(id=>"'"+id+"'").join(',')+')':''};delete from public.posts where id='${post}';`);}catch(e){failures.push(e);}
  const cleanup=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:(url,init)=>fetch(url,{...init,signal:AbortSignal.timeout(5000)})}});
  if(object)try{const gone=await cleanup.storage.from('media').remove([object]);assert.ifError(gone.error);}catch(e){failures.push(e);}
  for(const id of ids)try{const gone=await cleanup.auth.admin.deleteUser(id);assert.ifError(gone.error);}catch(e){failures.push(e);}
  if(failures.length)throw new AggregateError(failures,'Owned screening HTTP fixture cleanup failed');
 }
});
