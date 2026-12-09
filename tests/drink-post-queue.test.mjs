import {acknowledgedAudienceNotice} from './fixtures/acknowledged-audience-notice.mjs';
import test from'node:test';import assert from'node:assert/strict';import{UploadManager}from'../src/lib/posts/upload-manager.ts';
const pause=()=>new Promise(r=>setImmediate(r)),tile={tile:0,ml:300,eaten_at:'2026-11-03T12:00:00Z',time_zone:'Asia/Jakarta'};
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{resolve,promise};};
async function until(f){for(let i=0;i<200;i++){if(f())return;await pause();}throw Error('Queue did not settle');}
function store(){const rows=new Map(),intents=new Map();return{rows,intents,all:async()=>[...rows.values()],put:async row=>rows.set(row.operationId,structuredClone(row)),allIntents:async()=>[...intents.values()],putIntent:async intent=>intents.set(intent.operationId,structuredClone(intent)),removeIntent:async id=>intents.delete(id),remove:async id=>{rows.delete(id);intents.delete(id);},clear:async()=>{rows.clear();intents.clear();}};}
const draft=()=>({setProgress(){},setSnapshotListener(){},restore(){},snapshot:async()=>null,stage:async()=>{},submit:async()=>{throw Error('Drink must not publish ordinary analysis');}});
test('a tile is durable and pending before backend; two identical taps are separate intents',async()=>{
 const db=store(),held=gate(),bodies=[];const m=new UploadManager(db,draft,async()=>{},async(url,o)=>{assert.match(url,/api\/intake\/post/);const b=JSON.parse(o.body);assert.equal(db.rows.get(b.operation_id).drink.ml,300);assert.equal(b.owner_id,'owner');bodies.push(b);return held.promise.then(()=>Response.json({post_id:'post-'+b.operation_id},{status:201}));},undefined,undefined,undefined,acknowledgedAudienceNotice);await m.initialize('owner');
 const ids=await Promise.all([m.postDrink(tile,'Water300ml'),m.postDrink(tile,'Water300ml')]);await until(()=>bodies.length===2);assert.equal(new Set(ids).size,2);assert.ok(m.list().every(r=>r.kind==='drink'&&!r.postId));held.resolve();await until(()=>m.list().every(r=>r.postId));assert.equal(db.rows.size,0);
});
test('tile failure survives reload and account isolation, retry keeps operation and eaten-at',async()=>{
 const db=store(),bad=new UploadManager(db,draft,async()=>{},async()=>Response.json({error:'Offline'},{status:503}),undefined,undefined,undefined,acknowledgedAudienceNotice);await bad.initialize('owner');const id=await bad.postDrink(tile,'Water');await until(()=>bad.list()[0].state==='failed');
 const other=new UploadManager(db,draft,async()=>{},async()=>{throw Error('Other owner must not send');},undefined,undefined,undefined,acknowledgedAudienceNotice);await other.initialize('other');assert.deepEqual(other.list(),[]);
 let body;const restored=new UploadManager(db,draft,async()=>{},async(_u,o)=>{body=JSON.parse(o.body);return Response.json({post_id:'ready'},{status:201});},undefined,undefined,undefined,acknowledgedAudienceNotice);await restored.initialize('owner');restored.retry(id);await until(()=>restored.list()[0].postId==='ready');assert.equal(body.operation_id,id);assert.equal(body.eaten_at,tile.eaten_at);
});
test('typed drink caption uses the durable ordinary text pipeline before close and survives failure/reload',async()=>{
 const db=store(),held=gate();let publishes=0;
 const textDraft={...draft(),snapshot:async()=>({id:'text-upload',images:[],completed:[]}),submit:async(_caption,files,_location,_at,intent)=>{publishes++;assert.equal(intent,'text');assert.equal(files.length,0);await held.promise;throw Error('offline');}};
 const m=new UploadManager(db,()=>textDraft,async()=>{},undefined,undefined,undefined,undefined,acknowledgedAudienceNotice);await m.initialize('owner');const id=await m.postCaption('Water, 250 ml',tile.eaten_at);assert.equal(db.rows.get(id).caption,'Water, 250 ml');await until(()=>publishes===1);assert.equal(m.list()[0].text,true);held.resolve();await until(()=>m.list()[0].state==='failed');
 let restoredSnapshot;const good={...draft(),restore:s=>{restoredSnapshot=s;},snapshot:async()=>restoredSnapshot,submit:async()=>({postId:'text-upload'})};const restored=new UploadManager(db,()=>good,async()=>{},undefined,undefined,undefined,undefined,acknowledgedAudienceNotice);await restored.initialize('owner');restored.retry(id);await until(()=>restored.list()[0].postId==='text-upload');assert.equal(restoredSnapshot.id,'text-upload');
});
