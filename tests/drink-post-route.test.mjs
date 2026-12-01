import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';import{createClient}from'@supabase/supabase-js';import{signInAsTestUser,signInTestClient}from'../scripts/lib/session.mjs';
const checked=r=>{assert.ifError(r.error);return r.data;};
test('real drink HTTP intents are owner-scoped, atomic and cancel safely after unknown commits',{timeout:90000},async()=>{
 for(const k of['APP_URL','NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL'])assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env[k]).hostname));
 const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}}),{user}=await signInTestClient(1),cookie=await signInAsTestUser(1),otherCookie=await signInAsTestUser(2),origin=process.env.APP_URL,ops=[],posts=[],stages=[],paths=[];
 const hour=new Date();hour.setUTCMinutes(0,0,0);const bucket=hour.toISOString(),prior=checked(await db.from('user_call_hits').select('*').eq('user_id',user.id).eq('route','post').eq('hour',bucket));
 const request=(path,body,method='POST',auth=cookie)=>fetch(origin+path,{method,headers:{Cookie:auth,'Content-Type':'application/json'},body:JSON.stringify({time_zone:'UTC',...body})});
 const tile=()=>{const operation_id=randomUUID();ops.push(operation_id);return{operation_id,owner_id:user.id,tile:0,ml:250,eaten_at:new Date().toISOString()};};
 try{
  checked(await db.from('user_call_hits').upsert({user_id:user.id,route:'post',hour:bucket,hits:0},{onConflict:'user_id,route,hour'}));
  const t=tile();assert.equal((await request('/api/intake/post',t,'POST','')).status,401);assert.equal((await request('/api/intake/post',t,'POST',otherCookie)).status,404);
  const responses=await Promise.all([request('/api/intake/post',t),request('/api/intake/post',t)]),values=await Promise.all(responses.map(r=>r.json()));assert.ok(responses.every(r=>r.status===201),JSON.stringify(values));assert.equal(values[0].post_id,values[1].post_id);posts.push(values[0].post_id);
  assert.equal(checked(await db.from('intake_logs').select('ml').eq('post_id',values[0].post_id).single()).ml,250);assert.equal((await request('/api/intake/post',{...t,ml:500})).status,409);
  const second=await request('/api/intake/post',tile()),secondBody=await second.json();assert.equal(second.status,201);posts.push(secondBody.post_id);assert.notEqual(secondBody.post_id,values[0].post_id);
  assert.equal((await request('/api/intake/post',t,'DELETE')).status,200);assert.equal((await request('/api/intake/post',t)).status,410);
  const racing=tile(),race=await Promise.all([request('/api/intake/post',racing),request('/api/intake/post',racing,'DELETE')]);assert.ok([201,410].includes(race[0].status));assert.equal(race[1].status,200);const rr=checked(await db.from('drink_post_operations').select('post_id,cancelled').eq('operation_id',racing.operation_id).single());assert.equal(rr.cancelled,true);if(rr.post_id)posts.push(rr.post_id);
 }finally{
  if(paths.length)checked(await db.storage.from('media').remove(paths));if(posts.length)checked(await db.from('posts').delete().eq('user_id',user.id).in('id',posts));if(stages.length){checked(await db.from('post_upload_drafts').delete().eq('user_id',user.id).in('id',stages));checked(await db.from('jobs').delete().eq('kind','media_cleanup').eq('payload->>owner_id',user.id).in('payload->>deleted_post_id',stages).neq('status','running'));}if(ops.length)checked(await db.from('drink_post_operations').delete().eq('user_id',user.id).in('operation_id',ops));
  checked(await db.from('user_call_hits').delete().eq('user_id',user.id).eq('route','post').eq('hour',bucket));if(prior.length)checked(await db.from('user_call_hits').upsert(prior,{onConflict:'user_id,route,hour'}));
 }
});
