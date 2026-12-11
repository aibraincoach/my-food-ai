// Built disposable app gate: actual mode x transport x operation, no real keys.
import test from'node:test';import assert from'node:assert/strict';import{randomUUID}from'node:crypto';import{createClient}from'@supabase/supabase-js';import{signInTestClient}from'../../scripts/lib/session.mjs';import{createToken,redactAgentSecrets}from'../../src/lib/agents/tokens.ts';
const checked=r=>{assert.ifError(r.error);return r.data;};
test('actual agent access modes preserve RW DTOs, refuse RO writes and revoke address reads immediately',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');for(const key of ['APP_URL','NEXT_PUBLIC_SUPABASE_URL'])assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[key]).hostname));
 const admin=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}}),{client,user}=await signInTestClient(2),post=randomUUID(),posts=new Set([post]),keys=[];
 try{
  checked(await admin.from('posts').insert({id:post,user_id:user.id,status:'ready',caption:'Agent access fixture',analysis_initialized_at:new Date().toISOString(),render_time_zone:'UTC'}));
  const item=checked(await admin.from('post_items').insert({post_id:post,name:'Rice',portion_grams:100,source:'user'}).select('id').single());checked(await admin.from('item_nutrition').insert({post_item_id:item.id,calories:100,protein_g:1,carbs_g:20,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:'123'}));
  const issued={};for(const mode of ['read_only','read_write']){issued[mode]=await createToken(user.id,'Temporary '+mode,admin,mode);keys.push(issued[mode].id);}
  const call=async(mode,transport,operation)=>{
   const token=issued[mode].token,read=operation==='list_meals'||operation==='get_meal',detail=operation==='get_meal'||operation==='correct_meal';
   const path=(transport==='address'?'/agent/'+token:'/api/agent')+'/meals'+(detail?'/'+post:'');let response;
   try{response=await fetch(process.env.APP_URL+path,{method:read?'GET':'POST',headers:{...(transport==='bearer'?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(!read?{body:JSON.stringify(operation==='log_meal'?{caption:'RW access fixture',time_zone:'UTC'}:{text:'RW access correction'})}:{}),redirect:'manual'});}catch{throw Error('Local access-mode request failed');}
   const body=await response.json();if(body.id&&operation==='log_meal')posts.add(body.id);assert.equal(JSON.stringify(body).includes(token),false,'Credential must never be returned');return{response,body};
  };
  for(const mode of ['read_only','read_write'])for(const transport of ['bearer','address'])for(const operation of ['list_meals','get_meal','log_meal','correct_meal']){
   const{response,body}=await call(mode,transport,operation),write=operation==='log_meal'||operation==='correct_meal',forbidden=transport==='address'&&mode==='read_write'||write&&mode==='read_only';assert.equal(response.status,forbidden?403:write?201:200,mode+' '+transport+' '+operation+': '+redactAgentSecrets(JSON.stringify(body)));
   if(transport==='address'){assert.equal(response.headers.get('cache-control'),'no-store');assert.match(response.headers.get('x-robots-tag'),/noindex/);assert.equal(response.headers.get('referrer-policy'),'no-referrer');}
   if(!forbidden&&operation==='get_meal')assert.equal(body.id,post);
   if(!forbidden&&operation==='list_meals')assert.ok(body.meals.some(row=>row.id===post));
   if(!forbidden&&operation==='correct_meal'){const comment=Array.isArray(body.comment)?body.comment[0]:body.comment;assert.ok(comment?.id);assert.equal(comment.body,'RW access correction');assert.deepEqual(comment,checked(await admin.from('post_comments').select('*').eq('id',comment.id).single()),'Existing complete comment DTO is retained');}
  }
  for(const mode of ['read_only','read_write'])for(const suffix of ['', '/'+post]){const response=await fetch(process.env.APP_URL+'/agent/'+issued[mode].token+'/meals'+suffix,{method:'HEAD',redirect:'manual'});assert.equal(response.status,mode==='read_only'?200:403);assert.equal(await response.text(),'');assert.equal(response.headers.get('cache-control'),'no-store');}
  const ro=issued.read_only;const batch=await fetch(process.env.APP_URL+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+ro.token,'Content-Type':'application/json'},body:JSON.stringify([{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_meals'}},{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'log_meal',arguments:{caption:'Must not run',time_zone:'UTC'}}}])});assert.equal(batch.status,403);
  const link=await createToken(user.id,'Temporary ChatGPT',admin,'read_only','link'),expired=await createToken(user.id,'Temporary expired link',admin,'read_only','link');keys.push(link.id,expired.id);
  checked(await admin.from('agent_tokens').update({created_at:'2000-01-01T00:00:00Z',expires_at:'2000-01-31T00:00:00Z'}).eq('id',expired.id));
  const linkCall=async(credential,method,params)=>{const response=await fetch(process.env.APP_URL+'/mcp/k/'+credential,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params}),redirect:'manual'});const body=await response.json();assert.equal(JSON.stringify(body).includes(credential),false);assert.equal(response.headers.get('cache-control'),'no-store');assert.equal(response.headers.get('referrer-policy'),'no-referrer');return{response,body};};
  const tools=await linkCall(link.token,'tools/list');assert.equal(tools.response.status,200);assert.deepEqual(tools.body.result.tools.map(t=>t.name).sort(),['get_meal','list_meals']);
  for(const name of ['list_meals','get_meal']){const result=await linkCall(link.token,'tools/call',{name,arguments:{id:post}});assert.equal(result.response.status,200);assert.notEqual(result.body.result.isError,true);const data=JSON.parse(result.body.result.content[0].text);if(name==='get_meal')assert.equal(data.id,post);else assert.ok(data.meals.some(row=>row.id===post));}
  for(const name of ['log_meal','correct_meal'])assert.equal((await linkCall(link.token,'tools/call',{name,arguments:{id:post,caption:'Must not run',text:'Must not run',time_zone:'UTC'}})).response.status,403);
  assert.equal((await linkCall(expired.token,'tools/list')).response.status,401);
  checked(await admin.from('agent_tokens').update({revoked_at:new Date().toISOString()}).eq('id',link.id));assert.equal((await linkCall(link.token,'tools/list')).response.status,401);
  const activity=checked(await admin.from('agent_activity').select('*').in('token_id',keys));assert.ok(activity.every(row=>!JSON.stringify(row).includes(ro.token)));assert.ok(!activity.some(row=>row.token_id===ro.id&&['posted','corrected'].includes(row.action)));
  checked(await admin.from('agent_tokens').update({revoked_at:new Date().toISOString()}).eq('id',ro.id));for(const suffix of ['', '/'+post])assert.equal((await fetch(process.env.APP_URL+'/agent/'+ro.token+'/meals'+suffix,{method:'HEAD',redirect:'manual'})).status,401);for(const transport of ['address','bearer'])assert.equal((await call('read_only',transport,'list_meals')).response.status,401);
 }finally{
  // Only this test's token/post identities are removed; no shared-account sweep.
  if(posts.size)checked(await admin.from('posts').delete().in('id',[...posts]).eq('user_id',user.id));if(keys.length)checked(await admin.from('agent_tokens').delete().in('id',keys).eq('user_id',user.id));await client.auth.signOut({scope:'local'});
 }
});
