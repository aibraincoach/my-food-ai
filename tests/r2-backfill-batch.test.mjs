import test from 'node:test';import assert from 'node:assert/strict';import{planR2CopyBatch}from'../scripts/lib/r2-backfill-batch.mjs';
const deployment={revision:'a'.repeat(40),liveRevision:'a'.repeat(40),readyAt:'2026-12-05T00:00Z'};
const now=Date.parse('2026-12-06T08:00Z'),old='2026-12-05T00:00Z',recent='2026-12-06T07:30Z';const row=n=>({path:'owner/meal/'+n+'.jpg',bytes:10,sha256:'a'.repeat(64),referenced:true,modifiedAt:old});
test('one chunk caps at400 and leaves the rest for a later chunk',()=>{const r=planR2CopyBatch(Array.from({length:403},(_,i)=>row(i)),{now,createOnlyDeployment:deployment});assert.equal(r.copy.length,400);assert.equal(r.deferred.length,3);assert.equal(r.counts.copyBytes,4000);});
test('recent source writes are excluded without waiting',()=>{const r=planR2CopyBatch([{...row(0),modifiedAt:recent},{...row(1),modifiedAt:recent},row(2)],{now,createOnlyDeployment:deployment});assert.equal(r.copy.length,1);assert.equal(r.deferred.length,2);assert.equal(r.copy[0].eligibilityReason,'source older than window; verified create-only deployment exceeds capability lifetime');});
test('unreferenced objects are separate and never scheduled for copying',()=>{const r=planR2CopyBatch([{...row(0),referenced:false}],{now,createOnlyDeployment:deployment});assert.equal(r.copy.length,0);assert.equal(r.unreferenced.length,1);});
test('duplicates, malformed descriptors, traversal and excessive chunk limits refuse',()=>{for(const entries of [[row(0),row(0)],[{...row(0),path:'owner/../photo'}],[{...row(0),sha256:'bad'}],[{...row(0),bytes:-1}],[{...row(0),modifiedAt:'invalid'}]])assert.throws(()=>planR2CopyBatch(entries,{now,createOnlyDeployment:deployment}));for(const limit of [0,401,1.5])assert.throws(()=>planR2CopyBatch([row(0)],{now,limit,createOnlyDeployment:deployment}));});

test('copy planning refuses until create-only writers are confirmed live',()=>{assert.throws(()=>planR2CopyBatch([row(0)],{now}),/Verified create-only deployment/);});

test('an old object cannot certify while a pre-deploy overwrite capability may survive',()=>{
 for(const readyAt of ['2026-12-06T07:00Z','2026-12-06T06:00Z'])assert.throws(()=>planR2CopyBatch([row(0)],{now,createOnlyDeployment:{...deployment,readyAt}}),/overwrite capabilities/);
 assert.throws(()=>planR2CopyBatch([row(0)],{now,createOnlyDeployment:{...deployment,liveRevision:'b'.repeat(40)}}),/Verified create-only deployment/);
});
test('copy order is oldest modification first with a deterministic path tie break',()=>{
 const r=planR2CopyBatch([{...row(2),modifiedAt:'2026-12-05T01:00Z'},row(1),row(0)],{now,limit:2,createOnlyDeployment:deployment});assert.deepEqual(r.copy.map(x=>x.path),[row(0).path,row(1).path]);assert.equal(r.deferred[0].path,row(2).path);
});
