// A photo picked before the app knows who is signed in belongs to that person alone.
import {acknowledgedAudienceNotice} from './fixtures/acknowledged-audience-notice.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
const {UploadManager}=await import('../src/lib/posts/upload-manager.ts');
const {unownedPhotoNotice}=await import('../src/lib/posts/unowned-photo-notice.ts').catch(()=>({unownedPhotoNotice:{clear(){}}}));
const settle=async()=>{for(let i=0;i<30;i++)await new Promise(resolve=>setImmediate(resolve));};
const fields={caption:'',eatenAt:null,location:null,options:{}},photo=()=>new File(['photo'],'p.jpg',{type:'image/jpeg'});
function fixture(initial=[],intents=[]){
 unownedPhotoNotice.clear();
 const rows=new Map(initial.map(row=>[row.operationId,row])),sent=[],answers=[];
 const store={all:async()=>[...rows.values()],allIntents:async()=>intents,putIntent:async()=>{},removeIntent:async()=>{},remove:async id=>rows.delete(id),clear:async()=>rows.clear(),put:async row=>rows.set(row.operationId,structuredClone(row))};
 const draft=()=>({setProgress(){},setSnapshotListener(){},restore(){},retainFiles(){},snapshot:async()=>null,stage:async()=>{sent.push('stage');},submit:async()=>{sent.push('submit');return{postId:'p'};}});
 const m=new UploadManager(store,draft,async()=>{},async()=>{throw Error('no network');},()=>new Promise(resolve=>answers.push(resolve)),undefined,undefined,acknowledgedAudienceNotice);
 return{m,rows,sent,answer:async owner=>{for(const resolve of answers.splice(0))resolve(owner);await settle();}};
}
const attempts=async(m,id)=>{m.online();m.retry(id);const posted=await m.post(id);m.stage([photo()],fields,id);await settle();return posted;};

for(const order of ['before','after'])test(`person A's photo is never B's when A's name arrives ${order} B signs in`,async()=>{
 const f=fixture(),id=f.m.stage([photo()],fields);await settle();
 if(order==='before'){f.answer('a');void f.m.initialize('b');}else{void f.m.initialize('b');assert.deepEqual(f.m.list(),[]);assert.equal(f.m.newest(),null);assert.equal(f.m.fields(id),null);}
 await f.answer('a');await settle();const early=[...f.sent];
 const pending=attempts(f.m,id);await settle();await f.answer('b');
 assert.equal(await pending,false);assert.deepEqual(f.sent,early);
 assert.deepEqual(f.m.list(),[]);assert.ok([...f.rows.values()].every(row=>row.ownerId==='a'));assert.equal(f.rows.size,1,'A finds the photo again');
 assert.equal(f.m.unowned(),false);
});

test('a photo nobody can be shown to own is dropped with a notice, never sent',async()=>{
 const f=fixture(),id=f.m.stage([photo()],fields);await settle();void f.m.initialize('b');await f.answer(null);
 assert.equal(f.m.unowned(),true);const pending=attempts(f.m,id);await settle();await f.answer('b');
 assert.equal(await pending,false);assert.deepEqual(f.sent,[]);assert.deepEqual(f.m.list(),[]);assert.equal(f.rows.size,0);
 f.m.acknowledgeUnowned();assert.equal(f.m.unowned(),false);
});

test('while nobody is known the photo stays on the page, is not stored, and goes on once its owner is known',async()=>{
 const f=fixture(),id=f.m.stage([photo()],fields);await f.answer(null);
 assert.equal(f.m.list().length,1);assert.equal(f.rows.size,0);assert.deepEqual(f.sent,[]);assert.equal(f.m.unowned(),false);
 f.m.retry(id);await f.answer('a');await f.answer('a');void f.m.initialize('a');await settle();
 assert.deepEqual(f.sent,['stage']);assert.equal(f.rows.get(id).ownerId,'a');assert.equal(f.m.unowned(),false);
});

test('the owner known first keeps the photo and Post reports success (#1992)',async()=>{
 const f=fixture(),id=f.m.stage([photo()],fields),posted=f.m.post(id);await settle();void f.m.initialize('a');await f.answer('a');await f.answer('a');
 assert.equal(await posted,true);assert.ok(f.sent.includes('submit'));
});

const stored=patch=>({operationId:'old',ownerId:'',createdAt:1,reservedAt:1,...fields,files:[photo()],snapshot:null,posted:false,state:'failed',sent:0,total:5,...patch});
test('a photo an older version stored without an owner is removed with the notice',async()=>{
 const f=fixture([stored()]);await f.m.initialize('b');await settle();
 assert.deepEqual(f.m.list(),[]);assert.equal(f.rows.size,0);assert.equal(f.m.unowned(),true);assert.deepEqual(f.sent,[]);
});
for(const [who,seen] of [['a',1],['b',0]])test(`a stored photo whose posting names person A is ${seen?'theirs':'not shown to B, nor removed'}`,async()=>{
 const f=fixture([stored({posted:true})],[{operationId:'old',ownerId:'a',createdAt:1,postId:null,notEaten:false}]);await f.m.initialize(who);await settle();
 assert.equal(f.m.list().length,seen);assert.equal(f.rows.size,1);assert.equal(f.m.unowned(),false);
});

test('after a known person is replaced, an open sheet cannot stage or post their photo again',async()=>{
 const f=fixture();void f.m.initialize('a');const id=f.m.stage([photo()],fields);await settle();void f.m.initialize('b');await settle();
 const before=[...f.sent];assert.equal(await attempts(f.m,id),false);await assert.rejects(f.m.postFood({gtin:'1',eaten_at:'2026-01-01T00:00:00Z'},'x',[photo()],id));
 assert.deepEqual(f.sent,before);assert.deepEqual(f.m.list(),[]);assert.ok([...f.rows.values()].every(row=>row.ownerId==='a'));
});

test('the stored sign-in names its owner offline, in one piece or in chunks',async()=>{
 const {storedSessionOwner}=await import('../src/lib/auth/stored-session-owner.ts');
 const b64=value=>Buffer.from(JSON.stringify(value)).toString('base64url'),session=`base64-${b64({access_token:`h.${b64({sub:'a',exp:1})}.s`,pad:'x'.repeat(200)})}`,at='https://ref.supabase.co';
 assert.equal(await storedSessionOwner(`x=1; sb-ref-auth-token=${session}`,at),'a');
 assert.equal(await storedSessionOwner(`sb-ref-auth-token.0=${session.slice(0,90)}; sb-ref-auth-token.1=${session.slice(90)}`,at),'a');
 for(const cookies of ['','sb-other-auth-token='+session,'sb-ref-auth-token=broken'])assert.equal(await storedSessionOwner(cookies,at),null);
});
