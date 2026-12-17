import test from 'node:test';import assert from 'node:assert/strict';import{randomUUID,createHash}from'node:crypto';import{createClient}from'@supabase/supabase-js';import{createServerClient}from'@supabase/ssr';
const origin=process.env.NEXT_PUBLIC_SUPABASE_URL,app=process.env.APP_URL??process.env.NEXT_PUBLIC_SITE_URL;
assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(app).hostname,'127.0.0.1');
const admin=createClient(origin,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const checked=r=>{if(r.error)throw Error(r.error.message);return r.data;};
test('actual owner rename redirects old people URL and preserves UID follows requests meals and share links',async()=>{
 const signedOut=await fetch(app+'/api/profile/handle',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({handle:'unused'})});assert.equal(signedOut.status,401);assert.equal((await signedOut.json()).message_code,'handleSignedOut');
 const users=[],tag=randomUUID().slice(0,8),handles=['old_'+tag,'follower_'+tag,'pending_'+tag],password='Local-'+randomUUID()+'!',post=randomUUID(),hash=createHash('sha256').update(randomUUID()).digest('hex');
 try{
  for(let i=0;i<3;i++){const email='rename_'+i+'_'+tag+'@example.com',u=checked(await admin.auth.admin.createUser({email,password,email_confirm:true})).user;users.push(u);checked(await admin.from('profiles').insert({id:u.id,handle:handles[i]}));}
  checked(await admin.from('posts').insert({id:post,user_id:users[0].id,visibility:'only_me',status:'ready'}));
  checked(await admin.from('follows').insert([{follower_id:users[1].id,followee_id:users[0].id,status:'accepted'},{follower_id:users[2].id,followee_id:users[0].id,status:'pending'}]));
  assert.equal(checked(await admin.rpc('replace_meal_share_link',{p_post_id:post,p_user_id:users[0].id,p_sha256:hash,p_ciphertext:'A'.repeat(16)+'.'+'B'.repeat(51),p_key_version:'v1',p_show_name:true})),true);
  const jar=new Map(),db=createServerClient(origin,process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value})),setAll:rows=>{for(const{name,value}of rows)jar.set(name,value);}}});
  checked(await db.auth.signInWithPassword({email:users[0].email,password}));const cookie=[...jar].map(([n,v])=>n+'='+v).join('; ');
  const req=body=>fetch(app+'/api/profile/handle',{method:'PATCH',headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  const changed=await req({handle:'new_'+tag});assert.equal(changed.status,200);assert.equal((await changed.json()).handle,'new_'+tag);
  const foreign=await req({handle:'stolen_'+tag,user_id:users[1].id});assert.equal(foreign.status,403);assert.equal((await foreign.json()).message_code,'handleForbidden');
  const taken=await req({handle:handles[1]});assert.equal(taken.status,409);assert.equal((await taken.json()).message_code,'handleTaken');
  const unchanged=await req({handle:'new_'+tag});assert.equal(unchanged.status,409);assert.equal((await unchanged.json()).message_code,'handleUnchanged');
  for(const [tail, headers] of [['',{}],['',{cookie}],['/followers',{cookie}],['/following',{cookie}]]){
   const old=await fetch(app+'/people/'+handles[0]+tail+'?from=share',{headers,redirect:'manual'});
   assert.equal(old.status,307);assert.equal(new URL(old.headers.get('location'),app).pathname,'/people/new_'+tag+tail);assert.equal(new URL(old.headers.get('location'),app).search,'?from=share');assert.equal(old.headers.get('cache-control'),'private, no-store');
  }
  const host='noexcusesfoodapp.tech';
  const exposed=await fetch(app+'/people/'+handles[0]+'?from=share',{headers:{Host:host,'X-Forwarded-Proto':'https'},redirect:'manual'});
  assert.equal(exposed.status,307);
  const hostedLocation=exposed.headers.get('location');
  assert.ok(hostedLocation);
  const hostedTarget=new URL(hostedLocation,'https://'+host);
  assert.equal(hostedTarget.host,host);
  assert.equal(hostedTarget.pathname,'/people/new_'+tag);
  assert.equal(hostedTarget.search,'?from=share');
  assert.equal(exposed.headers.get('cache-control'),'private, no-store');
  const token='A'.repeat(22),tagged=await fetch(app+'/people/'+handles[0]+'?s='+token,{redirect:'manual'});
  assert.equal(tagged.status,307);assert.match(tagged.headers.get('set-cookie'),/__Host-mfa-share=/);
  const landed=await fetch(new URL(tagged.headers.get('location'),app),{redirect:'manual'});
  assert.equal(new URL(landed.headers.get('location'),app).pathname,'/people/new_'+tag);
  assert.deepEqual(checked(await db.rpc('social_person',{p_handle:handles[0]})),[]);
  assert.equal(checked(await db.rpc('social_person',{p_handle:'new_'+tag}))[0].handle,'new_'+tag);
  const follows=checked(await admin.from('follows').select('follower_id,followee_id,status').eq('followee_id',users[0].id));assert.equal(follows.length,2);assert.deepEqual(follows.map(x=>x.status).sort(),['accepted','pending']);
  assert.equal(checked(await admin.from('posts').select('user_id').eq('id',post).single()).user_id,users[0].id);
  const shared=checked(await admin.rpc('read_meal_share_link',{p_sha256:hash}));assert.equal(shared.id,post);assert.equal(shared.handle,'new_'+tag,'Existing share capability did not resolve same meal/current identity');
  const forbidden=await db.from('profiles').update({handle:'foreign_'+tag}).eq('id',users[1].id).select('id');assert.equal(forbidden.error,null);assert.deepEqual(forbidden.data,[]);
  assert.equal(checked(await admin.from('profiles').select('handle').eq('id',users[1].id).single()).handle,handles[1]);
 }finally{for(const u of users)checked(await admin.auth.admin.deleteUser(u.id));}
});
