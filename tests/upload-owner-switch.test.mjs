// A photo picked before the app knows who is signed in belongs to that person alone.
import {acknowledgedAudienceNotice} from './fixtures/acknowledged-audience-notice.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {createChunks,createServerClient,stringToBase64URL} from '@supabase/ssr';
const {UploadManager}=await import('../src/lib/posts/upload-manager.ts');
const {unownedPhotoNotice}=await import('../src/lib/posts/unowned-photo-notice.ts').catch(()=>({unownedPhotoNotice:{clear(){}}}));
const settle=async()=>{for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));};
const fields={caption:'',eatenAt:null,location:null,options:{}},photo=()=>new File(['photo'],'p.jpg',{type:'image/jpeg'});
const {PostUploadDraft}=await import('../src/lib/posts/create.ts');
function fixture({initial=[],intents=[],signedIn=null}={}){
 unownedPhotoNotice.clear();
 const rows=new Map(initial.map(row=>[row.operationId,row])),sent=[],now={signedIn,hold:null};
 const store={all:async()=>[...rows.values()].map(row=>structuredClone(row)),allIntents:async()=>intents,putIntent:async()=>{},removeIntent:async()=>{},remove:async id=>{if(now.failRemove)throw Error('locked');rows.delete(id);},clear:async()=>rows.clear(),put:async row=>{await now.hold;rows.set(row.operationId,structuredClone(row));}};
 const draft=()=>({setProgress(){},setSnapshotListener(){},restore(){},retainFiles(){},snapshot:async()=>null,stage:async()=>{sent.push('stage');},submit:async()=>{sent.push('submit');return{postId:'p'};}});
 const m=new UploadManager(store,draft,async()=>{},async(url)=>{sent.push(url);throw Error('no network');},()=>now.signedIn,undefined,undefined,acknowledgedAudienceNotice);
 return{m,rows,sent,now};
}
const other={caption:'from B',eatenAt:null,location:null,options:{}};
/** Everything the page can do with an upload it still knows the id of. */
async function everyAction(m,id){
 assert.deepEqual(m.list(),[]);assert.equal(m.newest(),null);assert.equal(m.fields(id),null);
 m.online();m.retry(id);m.update(id,other);assert.equal(m.stage([photo()],other,id),id);
 assert.equal(await m.post(id),false);await m.remove(id);await m.acknowledgeLost(id);await m.discardFood(id);await m.discardDrink(id);
 await assert.rejects(m.postFood({gtin:'1',eaten_at:'2026-01-01T00:00:00Z'},'x',[photo()],id));await settle();
}

for(const [when,first] of [['at once',async()=>{}],['after a moment',settle]])
for(const known of [false,true])test(`A, B, A: B ${when} replaces A, whom the app ${known?'was told about':'only read from the sign-in'}; B can do nothing with A's photo and A gets it back`,async()=>{
 const f=fixture({signedIn:'a'});if(known)void f.m.initialize('a');
 const id=f.m.stage([photo()],{...fields,caption:'mine'});await first();
 f.now.signedIn='b';void f.m.initialize('b');const early=[...f.sent];
 await everyAction(f.m,id);assert.deepEqual(f.sent.filter(step=>step!=='stage'),[]);assert.ok(f.sent.length<=early.length+1);
 const row=f.rows.get(id);assert.deepEqual([f.rows.size,row.ownerId,row.caption,row.posted],[1,'a','mine',false]);assert.equal(f.m.unowned(),false);
 f.now.signedIn='a';await f.m.initialize('a');await settle();
 assert.equal(f.m.list().length,1);assert.equal(f.m.stage(f.m.newest().files,{...fields,caption:'edited'},id),id);assert.equal(f.m.fields(id).caption,'edited');
 assert.equal(await f.m.post(id),true);await settle();assert.ok(f.sent.includes('submit'));
});

const actions={
 post:(m,id)=>m.post(id),stage:(m,id)=>m.stage([photo()],other,id),retry:(m,id)=>m.retry(id),remove:(m,id)=>m.remove(id),online:m=>m.online(),
 edit:(m,id)=>m.update(id,other),scan:(m,id)=>m.postFood({gtin:'1',eaten_at:'2026-01-01T00:00:00Z'},'x',[photo()],id).catch(()=>{}),
};
for(const [name,act] of Object.entries(actions))test(`B signs in from another window and this page isn't told: ${name} does nothing to A's photo`,async()=>{
 const f=fixture({signedIn:'a'});void f.m.initialize('a');const id=f.m.stage([photo()],{...fields,caption:'mine'});await settle();const before=f.sent.length;
 f.now.signedIn='b';await act(f.m,id);await settle();
 assert.deepEqual(f.sent.slice(before),[]);const row=f.rows.get(id);assert.deepEqual([row.ownerId,row.caption,row.posted],['a','mine',false]);
 if(name!=='online')assert.deepEqual(f.m.list(),[]);
});

test('a photo waiting to send again is not sent once another window signs B in',async()=>{
 const f=fixture({signedIn:'a'});void f.m.initialize('a');const id=f.m.stage([photo()],fields);f.now.signedIn='b';await settle();
 assert.deepEqual(f.sent,[]);assert.equal(f.rows.get(id).ownerId,'a');
});

for(const known of [false,true])for(const [step,at] of [['preparing the photo','encode'],['the wait before sending again','delay']])
test(`another person signs in during ${step} and the page ${known?'hears of it':'is not told'}: the photo is not sent as them`,async()=>{
 unownedPhotoNotice.clear();const sent=[];let person='a',m;const switchTo=()=>{if(person==='a'){person='b';if(known)void m.initialize('b');}};
 const image={original:new Blob(['o']),feed:new Blob(['f']),phash:'1',width:1,height:1};
 const draft=()=>new PostUploadDraft(async()=>{if(at==='encode'){await settle();switchTo();}return image;},async()=>{sent.push(person);return Response.json({},{status:503});});
 const store={all:async()=>[],allIntents:async()=>[],put:async()=>{},putIntent:async()=>{},removeIntent:async()=>{},remove:async()=>{},clear:async()=>{}};
 m=new UploadManager(store,draft,async()=>{if(at==='delay')switchTo();},async()=>{throw Error('no network');},()=>person,undefined,undefined,acknowledgedAudienceNotice);
 void m.initialize('a');void m.post(m.stage([photo()],fields));await settle();await settle();assert.equal(person,'b');assert.ok(!sent.includes('b'),sent.join());if(at==='delay')assert.ok(sent.length);
});

test('a sign-in that cannot be read for a moment keeps the person already known',async()=>{
 const f=fixture({signedIn:'a'});void f.m.initialize('a');f.now.signedIn=null;const id=f.m.stage([photo()],fields);
 assert.equal(await f.m.post(id),true);await settle();assert.equal(f.m.unowned(),false);assert.ok(f.sent.includes('submit'));
});

test('a photo still being written when B signs in is kept for A, not lost',async()=>{
 const f=fixture({signedIn:'a'});let release;f.now.hold=new Promise(resolve=>{release=resolve;});
 const id=f.m.stage([photo()],fields);await settle();f.now.signedIn='b';void f.m.initialize('b');release();await settle();assert.equal(f.rows.get(id).ownerId,'a');
});

test("a scanned product's pack photo is never posted by the next person",async()=>{
 const f=fixture({signedIn:'a'}),file=photo(),id=f.m.stage([file],fields);f.now.signedIn='b';void f.m.initialize('b');
 await assert.rejects(f.m.postFood({gtin:'1',eaten_at:'2026-01-01T00:00:00Z'},'x',[file],id));await settle();
 assert.deepEqual(f.m.list(),[]);assert.ok(!f.sent.some(step=>String(step).startsWith('/api')));
});

test('a photo nobody can be shown to own stays on the page, unstored and unsent, then goes with a notice when someone is known',async()=>{
 const f=fixture(),id=f.m.stage([photo()],fields);await settle();
 assert.equal(f.m.list().length,1);assert.equal(f.m.list()[0].state,'failed');assert.equal(await f.m.post(id),false);f.m.retry(id);await settle();
 assert.equal(f.rows.size,0);assert.deepEqual(f.sent,[]);assert.equal(f.m.unowned(),false);
 f.now.signedIn='b';void f.m.initialize('b');assert.equal(f.m.unowned(),true);await everyAction(f.m,id);assert.deepEqual(f.sent,[]);assert.equal(f.rows.size,0);
 f.m.acknowledgeUnowned();assert.equal(f.m.unowned(),false);
});

test('Post reports success for a photo picked before the app is told who is signed in (#1992)',async()=>{
 const f=fixture({signedIn:'owner'}),id=f.m.stage([photo()],fields),posted=f.m.post(id);void f.m.initialize('owner');
 assert.equal(await posted,true);await settle();assert.ok(f.sent.includes('submit'));
});

test('signing out leaves nothing, and the next person sees neither the photo nor the notice',async()=>{
 const f=fixture({signedIn:'a'}),id=f.m.stage([photo()],fields);await settle();unownedPhotoNotice.set('a');
 f.now.signedIn=null;await f.m.clear();assert.equal(f.rows.size,0);f.now.signedIn='b';void f.m.initialize('b');await everyAction(f.m,id);
 assert.equal(f.rows.size,0);assert.equal(f.m.unowned(),false);
});

const stored=patch=>({operationId:'old',ownerId:'',createdAt:1,reservedAt:1,...fields,files:[photo()],snapshot:null,posted:false,state:'failed',sent:0,total:5,...patch});
test('a photo an older version stored without an owner is removed with the notice',async()=>{
 const f=fixture({initial:[stored()]});await f.m.initialize('b');await settle();
 assert.deepEqual(f.m.list(),[]);assert.equal(f.rows.size,0);assert.equal(f.m.unowned(),true);assert.deepEqual(f.sent,[]);
});
test('a text-only draft without an owner goes without speaking of a photo',async()=>{
 const f=fixture({initial:[stored({files:[]})]});await f.m.initialize('b');await settle();assert.equal(f.rows.size,0);assert.equal(f.m.unowned(),false);
});

for(const act of [async()=>{},async(m,id)=>{m.update(id,{caption:'later'});}])test("a save still under way when the person changes never comes back after a sign-out",async()=>{
 const f=fixture({signedIn:'a'});let release;f.now.hold=new Promise(resolve=>{release=resolve;});const id=f.m.stage([photo()],fields);await settle();await act(f.m,id);
 f.now.signedIn='b';void f.m.initialize('b');f.now.signedIn=null;const cleared=f.m.clear();await settle();release();await cleared;await settle();assert.equal(f.rows.size,0);
});

test("the last words A typed are kept for A when B signs in before they are saved",async()=>{
 const f=fixture({signedIn:'a'});let release;f.now.hold=new Promise(resolve=>{release=resolve;});const id=f.m.stage([photo()],fields);await settle();f.m.update(id,{caption:'last words'});
 f.now.signedIn='b';void f.m.initialize('b');release();await settle();assert.deepEqual([f.rows.get(id).caption,f.rows.get(id).ownerId],['last words','a']);
});

test("a removal that fails after the person changed doesn't put A's photo in front of B",async()=>{
 const f=fixture({signedIn:'a'}),id=f.m.stage([photo()],fields);await settle();f.now.failRemove=true;
 const removing=assert.rejects(f.m.remove(id));f.now.signedIn='b';void f.m.initialize('b');await removing;assert.deepEqual(f.m.list(),[]);
});

test('an open sheet hears of every change of person, and not of the first one',async t=>{
 const heard=[],before=globalThis.window;globalThis.window={dispatchEvent:event=>heard.push(event.type)};t.after(()=>{if(before===undefined)delete globalThis.window;else globalThis.window=before;});
 const f=fixture({signedIn:'a'}),count=()=>heard.filter(type=>type==='uploads-released').length;f.m.stage([photo()],fields);void f.m.initialize('a');assert.equal(count(),0);
 void f.m.initialize('b');assert.equal(count(),1);await f.m.clear();assert.equal(count(),2);await settle();
 const source=readFileSync(new URL('../src/components/CaptureSheet.tsx',import.meta.url),'utf8');assert.match(source,/addEventListener\('uploads-released',released\)/);
 assert.match(readFileSync(new URL('../src/components/NavigationControls.tsx',import.meta.url),'utf8'),/addEventListener\('uploads-released',closeEntry\)/);
});

test('only OK answers the notice, not a tab change',()=>{
 const source=readFileSync(new URL('../src/components/UnownedPhotoNotice.tsx',import.meta.url),'utf8');
 assert.match(source,/onClose=\{stay\}/);assert.match(source,/onClick=\{uploadManager\.acknowledgeUnowned\}/);
});

test('the notice survives a reload and is answered in every tab',t=>{
 const values=new Map(),before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)}});
 t.after(()=>{if(before)Object.defineProperty(globalThis,'localStorage',before);else delete globalThis.localStorage;});
 unownedPhotoNotice.set('a');assert.equal(values.size,1);assert.equal(unownedPhotoNotice.waiting('a'),true);assert.equal(unownedPhotoNotice.waiting('b'),false,'it is not the next person\'s');values.clear();assert.equal(unownedPhotoNotice.waiting('a'),false,'another tab answered it');
});

test('the sign-in as the library stores it names its owner at once, offline and beside odd cookies',async()=>{
 const {storedSessionOwner}=await import('../src/lib/auth/stored-session-owner.ts');
 const at='https://ref.supabase.co',jar=new Map(),part=value=>Buffer.from(JSON.stringify(value)).toString('base64url');
 const token=`${part({alg:'HS256'})}.${part({sub:'a',exp:1})}.${part('s')}`;
 const write=pairs=>{for(const {name,value} of pairs){if(value)jar.set(name,encodeURIComponent(value));else jar.delete(name);}};
 for(const size of [10,9000]){
  jar.clear();const client=createServerClient(at,'key',{cookies:{getAll:()=>[...jar].map(([name,value])=>({name,value:decodeURIComponent(value)})),setAll:write}});
  // The library's own writer, for one cookie and for several.
  const session={access_token:token,refresh_token:'r',token_type:'bearer',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'a',pad:'x'.repeat(size)}};
  await client.auth.storage.setItem('sb-ref-auth-token',JSON.stringify(session));if(!jar.size)write(createChunks('sb-ref-auth-token','base64-'+stringToBase64URL(JSON.stringify(session))));
  assert.equal(jar.size>1,size>4000);const line=[...jar].map(([name,value])=>`${name}=${value}`).join('; ');
  assert.equal(storedSessionOwner(`promo=50%; ${line}; odd=%zz`,at),'a');
 }
 assert.equal(storedSessionOwner('sb-ref-auth-tokenx; sb-ref-auth-token='+encodeURIComponent(JSON.stringify({access_token:token})),at),'a');
 for(const cookies of ['','promo=50%','sb-other-auth-token=base64-x','sb-ref-auth-token=broken%'])assert.equal(storedSessionOwner(cookies,at),null);
});

test("B signs in from another window and this page isn't told: A's photo is no longer shown, and A finds it again",async()=>{
 const f=fixture({signedIn:'a'});void f.m.initialize('a');const id=f.m.stage([photo()],{...fields,caption:'mine'});await settle();
 // Reading must not change anything: a sheet reads while it is being drawn.
 let changes=0;f.m.subscribe(()=>{changes++;});f.now.signedIn='b';
 assert.equal(f.m.newest(),null);assert.deepEqual(f.m.list(),[]);assert.equal(f.m.fields(id),null);assert.equal(changes,0);
 f.now.signedIn='a';assert.equal(f.m.newest().caption,'mine');
});

test("every photo request names its owner; when the server refuses B's sign-in, A's draft stays and A can send it",async()=>{
 unownedPhotoNotice.clear();const rows=new Map(),seen=[];let person='a',arrives='b';
 const image={original:new Blob(['o']),feed:new Blob(['f']),phash:'1',width:1,height:1};
 // The page still reads A at the instant it sends; the request arrives with B's cookie.
 const request=async(url,options)=>{if(url!=='/api/posts')return new Response(null,{status:200});const body=JSON.parse(options.body);const from=new Headers(options.headers).get('x-signed-in-as');seen.push([options.method,from,arrives]);
  if(from!==arrives){person=arrives;return Response.json({message_code:'route_ac6a88b19530'},{status:401});}
  return Response.json(options.method==='POST'?{postId:body.operation_id,uploads:[{position:0,originalSignedUrl:'/o',originalPath:'a/o',feedSignedUrl:'/f',feedPath:'a/f'}]}:{ok:true});};
 const store={all:async()=>[...rows.values()].map(row=>structuredClone(row)),allIntents:async()=>[],put:async row=>{rows.set(row.operationId,structuredClone(row));},putIntent:async()=>{},removeIntent:async()=>{},remove:async id=>{rows.delete(id);},clear:async()=>{}};
 const m=new UploadManager(store,()=>new PostUploadDraft(async()=>image,request),async()=>{},async()=>{throw Error('no network');},()=>person,undefined,undefined,acknowledgedAudienceNotice);
 void m.initialize('a');const id=m.stage([photo()],{...fields,caption:'mine'});await settle();
 assert.deepEqual(seen,[['POST','a','b']]);assert.deepEqual(m.list(),[]);assert.deepEqual([rows.get(id).ownerId,rows.get(id).caption,rows.get(id).posted],['a','mine',false]);
 person=arrives='a';await m.initialize('a');await settle();assert.equal(m.fields(id).caption,'mine');assert.equal(await m.post(id),true);await settle();
 assert.ok(seen.some(([method,owner])=>method==='PUT'&&owner==='a'));assert.ok(seen.every(([,owner])=>owner==='a'));assert.equal(rows.size,0);
});

for(const [name,start,url] of [['a food',m=>m.postFood({fdc_id:1,eaten_at:'2026-01-01T00:00:00Z'},'Food of A'),'/api/posts/food'],['a drink',m=>m.postDrink({kind:'water',eaten_at:'2026-01-01T00:00:00Z'},'Drink of A'),'/api/intake/post']])test(`${name} refused because B signed in is let go at once, and A's stored one carries on when A is back`,async()=>{
 const rows=new Map(),seen=[],shown=[];let person='a',arrives='b';
 const request=async(input,options)=>{const from=new Headers(options.headers).get('x-signed-in-as');seen.push([input,from]);if(from!==arrives){person=arrives;return Response.json({message_code:'route_ac6a88b19530'},{status:401});}return Response.json({post_id:'p1',postId:'p1'});};
 const store={all:async()=>[...rows.values()].map(row=>structuredClone(row)),allIntents:async()=>[],put:async row=>{rows.set(row.operationId,structuredClone(row));},putIntent:async()=>{},removeIntent:async()=>{},remove:async id=>{rows.delete(id);},clear:async()=>{}};
 const m=new UploadManager(store,()=>new PostUploadDraft(),async()=>{},request,()=>person,undefined,undefined,acknowledgedAudienceNotice);
 await m.initialize('a');m.subscribe(()=>{if(person==='b')shown.push(...m.list());});const id=await start(m);await settle();
 assert.deepEqual(seen,[[url,'a']]);assert.deepEqual(shown,[],'B never sees it');assert.deepEqual([rows.get(id).ownerId,rows.get(id).state],['a','uploading'],'not stored as failed');
 person=arrives='a';await m.initialize('a');await settle();assert.equal(seen.length,2,'it is sent again by itself');assert.ok(seen.every(([,from])=>from==='a'));
});

for(const [name,post] of [['a barcode or label photo',m=>m.postFood({label:{},eaten_at:'2026-01-01T00:00:00Z'},'x',[photo()])],['a typed meal',m=>m.postCaption('from A','2026-01-01T00:00:00Z')]])test(`${name} A left open isn't posted as B`,async()=>{
 const f=fixture({signedIn:'a'});void f.m.initialize('a');await settle();f.now.signedIn='b';
 await assert.rejects(post(f.m));await settle();assert.deepEqual(f.sent,[]);assert.equal(f.rows.size,0);
 await post(f.m);await settle();assert.ok(f.sent.length,'the next one is B\'s own');
});

for(const [name,start] of [['a food',m=>m.postFood({fdc_id:1,eaten_at:'2026-01-01T00:00:00Z'},'Food of A')],['a drink',m=>m.postDrink({kind:'water',eaten_at:'2026-01-01T00:00:00Z'},'Drink of A')]])test(`B signs in while A cancels ${name}: A's cancel isn't marked failed or shown to B, and goes out for A later`,async()=>{
 unownedPhotoNotice.clear();const rows=new Map(),seen=[],shown=[];let person='a',arrives='a',fail=true;
 const request=async(input,options)=>{const from=new Headers(options.headers).get('x-signed-in-as');seen.push([options.method,from]);
  if(from!==arrives)return Response.json({message_code:'route_ac6a88b19530'},{status:401});
  if(options.method==='DELETE'&&fail){fail=false;person=arrives='b';return Response.json({message_code:'route_ac6a88b19530'},{status:401});}
  return options.method==='DELETE'?Response.json({ok:true}):Response.json({message_code:'x'},{status:503});};
 const store={all:async()=>[...rows.values()].map(row=>structuredClone(row)),allIntents:async()=>[],put:async row=>{rows.set(row.operationId,structuredClone(row));},putIntent:async()=>{},removeIntent:async()=>{},remove:async id=>{rows.delete(id);},clear:async()=>{}};
 const m=new UploadManager(store,()=>new PostUploadDraft(),async()=>{},request,()=>person,undefined,undefined,acknowledgedAudienceNotice);
 await m.initialize('a');m.subscribe(()=>{if(person==='b')shown.push(...m.list());});const id=await start(m);await settle();
 await (name==='a food'?m.discardFood(id):m.discardDrink(id));await settle();
 assert.ok(seen.some(([method])=>method==='DELETE'));assert.deepEqual(shown,[],'B never sees it');
 assert.equal(rows.get(id).ownerId,'a');assert.notEqual(rows.get(id).state,'failed');assert.equal(rows.get(id).cancelRequested,true);
 person=arrives='a';await m.initialize('a');await settle();assert.equal(seen.at(-1)[0],'DELETE');assert.equal(rows.size,0);
});

test("work still running for A after a switch and a sign-out can't store A's photo again",async()=>{
 const f=fixture({signedIn:'a'});let resume;const id=f.m.stage([photo()],fields);await settle();
 const entry=f.m.entries.get(id);entry.draft.snapshot=()=>new Promise(resolve=>{resume=()=>resolve(null);});
 f.now.signedIn='b';void f.m.initialize('b');f.now.signedIn=null;await f.m.clear();assert.equal(f.rows.size,0);
 resume?.();await f.m.persist(entry).catch(()=>{});await settle();assert.equal(f.rows.size,0);
});
