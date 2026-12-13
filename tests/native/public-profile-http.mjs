import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import {createClient} from '@supabase/supabase-js';

assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
const api=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
const app=new URL(process.env.APP_URL??process.env.NEXT_PUBLIC_SITE_URL);
for(const url of [api,app])assert.equal(url.hostname,'127.0.0.1');

const boundedFetch=(input,init={})=>fetch(input,{
 ...init,signal:AbortSignal.any([...(init.signal?[init.signal]:[]),AbortSignal.timeout(8000)]),
});
const admin=createClient(api.href,process.env.SUPABASE_SECRET_KEY,{
 auth:{persistSession:false,autoRefreshToken:false},global:{fetch:boundedFetch},
});
const checked=result=>{if(result.error)throw Error(result.error.message);return result.data;};
const get=path=>boundedFetch(new URL(path,app),{redirect:'manual',headers:{cookie:'lang=en'}});

test('actual signed-out profile HTML and next-page API expose only the public post set',async()=>{
 const tag=randomUUID(),handle='public_'+tag.slice(0,12);
 let owner;
 try{
  owner=checked(await admin.auth.admin.createUser({email:handle+'@example.com',password:'Local-'+tag+'!',email_confirm:true})).user;
  checked(await admin.from('profiles').insert({id:owner.id,handle}));
  const makePost=(visibility,index)=>({
   id:randomUUID(),user_id:owner.id,visibility,status:'ready',
   caption:tag+'-'+visibility+'-'+index,eaten_at:new Date(Date.UTC(2026,0,1,0,index)).toISOString(),
  });
  const visible=Array.from({length:22},(_,index)=>makePost('everyone',index));
  const hidden=[makePost('followers',23),makePost('only_me',24)];
  checked(await admin.from('posts').insert([...visible,...hidden]));
  const document=await get('/people/'+handle);
  assert.equal(document.status,200);
  assert.equal(document.headers.get('location'),null);
  assert.match(document.headers.get('cache-control'),/private.*no-store/);
  assert.ok(document.headers.getSetCookie().every(cookie=>!/^sb-.*auth-token=/.test(cookie)));
  const html=await document.text();
  assert.deepEqual([...html.matchAll(/data-post-id="([0-9a-f-]+)"/g)].map(match=>match[1]),
   visible.slice(2).reverse().map(row=>row.id));
  for(const post of hidden)assert.ok(!html.includes(post.id));
  assert.ok(html.includes('returnTo=%2Fpeople%2F'+handle));

  const route='/api/social?author='+handle;
  const first=await get(route);
  assert.equal(first.status,200);
  assert.match(first.headers.get('cache-control'),/private.*no-store/);
  const page=await first.json();
  assert.deepEqual(page.cards.map(card=>card.id),visible.slice(2).reverse().map(row=>row.id));
  assert.ok(page.next);
  const next=await get(route+'&before='+encodeURIComponent(page.next));
  assert.equal(next.status,200);
  const last=await next.json();
  assert.deepEqual(last.cards.map(card=>card.id),visible.slice(0,2).reverse().map(row=>row.id));
  assert.ok([...page.cards,...last.cards].every(card=>card.visibility==='everyone'));
  assert.equal(last.next,null);

  const missing=await get('/people/missing_'+tag.slice(0,12));
  assert.equal(missing.status,404);
  assert.equal(missing.headers.get('location'),null);
  assert.match(missing.headers.get('content-type'),/text\/html/);
  assert.match(await missing.text(),/Not found/i);
 }finally{
  if(owner)checked(await admin.auth.admin.deleteUser(owner.id));
 }
});
