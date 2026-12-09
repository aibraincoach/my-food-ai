import test from 'node:test';import assert from 'node:assert/strict';
import {UploadManager} from '../src/lib/posts/upload-manager.ts';
import {ensurePublicAudienceNotice} from '../src/lib/social/public-audience-notice.ts';
const turn=()=>new Promise(setImmediate),food={fdc_id:123,query:'meal',eaten_at:'2026-12-09T00:00:00Z'};
const store=()=>{const rows=new Map(),intents=new Map();return{rows,all:async()=>[],allIntents:async()=>[],put:async row=>rows.set(row.operationId,row),putIntent:async row=>intents.set(row.operationId,row),removeIntent:async id=>intents.delete(id),remove:async id=>rows.delete(id)};};
const draft=()=>({setProgress(){},setSnapshotListener(){},snapshot:async()=>null,stage:async()=>{},submit:async()=>{throw Error('Food cannot use photo publication');}});
test('actual common food/search publication waits for visible notice and durable acknowledgement',async()=>{
 const events=[],db=store();let release,shown=false;
 const visible=new Promise(resolve=>{release=resolve;});
 const gate=audience=>ensurePublicAudienceNotice(audience,async()=>{shown=true;events.push('render');await visible;events.push('visible');},async(_url,init={})=>{events.push(init.method??'GET');return Response.json(init.method==='POST'?{acknowledged:true}:{needed:true,acknowledged:false});});
 const manager=new UploadManager(db,draft,async()=>{},async()=>{events.push('publish');return Response.json({post_id:'meal'});},async()=> 'owner',undefined,undefined,gate);
 await manager.initialize('owner');const posting=manager.postFood(food,'Meal');for(let i=0;i<10&&!shown;i++)await turn();assert.equal(shown,true);assert.equal(db.rows.size,1);assert.equal([...db.rows.values()][0].posted,true);assert.deepEqual(events,['GET','render']);release();await posting;for(let i=0;i<10&&!events.includes('publish');i++)await turn();assert.deepEqual(events,['GET','render','visible','POST','publish']);
});
test('occluded notice blocks publication but keeps a durable posted intent for retry',async()=>{
 const db=store();let sent=0,acks=0;
 const gate=audience=>ensurePublicAudienceNotice(audience,async()=>{throw Error('Toast behind a modal');},async(_url,init={})=>{if(init.method==='POST')acks++;return Response.json({needed:true,acknowledged:false});});
 const manager=new UploadManager(db,draft,async()=>{},async()=>{sent++;return Response.json({post_id:'wrong'});},async()=> 'owner',undefined,undefined,gate);
 await manager.initialize('owner');const id=await manager.postFood(food,'Meal');for(let i=0;i<20&&manager.list()[0]?.state!=='failed';i++)await turn();assert.equal(sent,0);assert.equal(acks,0);assert.equal(db.rows.size,1);assert.equal(db.rows.get(id).posted,true);assert.equal(manager.list()[0].state,'failed');
});

test('cancelling while a notice is pending reconciles without waiting or publishing',async()=>{
 const db=store(),methods=[];let entered=false;
 const gate=(_audience,signal)=>new Promise((resolve,reject)=>{entered=true;signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});});
 const manager=new UploadManager(db,draft,async()=>{},async(_url,init)=>{methods.push(init.method);return Response.json({});},async()=> 'owner',undefined,undefined,gate);
 await manager.initialize('owner');const id=await manager.postFood(food,'Meal');for(let i=0;i<20&&!entered;i++)await turn();assert.equal(entered,true);await manager.discardFood(id);for(let i=0;i<20&&manager.list().length;i++)await turn();assert.deepEqual(methods,['DELETE']);assert.equal(manager.list().length,0);
});
for(const phase of ['notice','final persistence'])test('explicit audience widening during '+phase+' is inspected again before actual publication',async()=>{
 const db=store(),checked=[],published=[];let manager,id,changed=false;
 const change=()=>{changed=true;manager.update(id,{options:{audience:'everyone'}});};
 const put=db.put;db.put=async row=>{await put(row);if(phase==='final persistence'&&row.publishStarted&&!changed)change();};
 const gate=async audience=>{checked.push(audience);if(phase==='notice'&&!changed)change();};
 const make=()=>({...draft(),submit:async(_caption,_files,_location,_time,_kind,options)=>{published.push(options.audience);return{postId:'meal'};}});
 manager=new UploadManager(db,make,async()=>{},async()=>assert.fail('Text must use its draft'),async()=> 'owner',undefined,undefined,gate);
 await manager.initialize('owner');id=manager.stage([],{caption:'Meal',eatenAt:food.eaten_at,location:null,options:{audience:'only_me'}});await manager.post(id);
 for(let i=0;i<40&&!published.length;i++)await turn();
 assert.deepEqual(checked,['only_me','everyone']);assert.deepEqual(published,['everyone']);
});
