import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileR2} from '../scripts/lib/r2-count-service.mjs';
const sha='a'.repeat(64),path='owner/post/0.jpg';
const object=(p=path,changes={})=>({path:p,bytes:'10',updatedAt:'2026-12-14T00:00:00Z',class:'live',references:['post_media'],...changes});
function fixture(){
 const snapshot={objects:[object()]},input={inventory:{snapshot,chunks:[{paths:[path]}]},live:snapshot,certificates:new Map([[path,{bytes:10,sha256:sha}]]),hashAll:true};
 const io={head:async()=>({bytes:10,type:'image/jpeg'}),hash:async()=>sha,references:async()=>[],sourceMissing:async()=>true};
 return{input,io};
}
const run=async edit=>{const f=fixture();edit?.(f);return reconcileR2(f.input,f.io);};
test('matching R2 hash, certificate and inventory are ready',async()=>assert.equal((await run()).summary.r2OnlyReady,true));
for(const [name,edit,field] of [
 ['failed journal',f=>f.input.journal=new Map([[path,{state:'failed'}]]),'failed'],
 ['no certificate',f=>f.input.certificates.clear(),'copiedUncertified'],
 ['size mismatch',f=>f.io.head=async()=>({bytes:11}),'failed'],
 ['hash mismatch',f=>f.io.hash=async()=>'b'.repeat(64),'failed'],
 ['R2 error',f=>f.io.head=async()=>{throw{status:503};},'failed'],
 ['live draft primary gap',f=>{f.input.draftPaths=[path];f.io.sourcePresent=async()=>false;},'liveDraftPathsNotInInventory'],
 ['referenced zero-size live object',f=>f.input.live={objects:[object(path,{bytes:'0'})]},'referencedNotCopied'],
])test(name+' blocks the switch',async()=>{const {summary}=await run(edit);assert.equal(summary[field],1);assert.equal(summary.r2OnlyReady,false);});
for(const referenced of [false,true])test('source-gone requires a confirmed 404 and current unreferenced state: '+referenced,async()=>{
 const {summary}=await run(f=>{f.input.live={objects:[]};f.io.head=async()=>{throw{status:404};};f.io.references=async()=>referenced?[path]:[];});
 assert.equal(summary.sourceGone,referenced?0:1);assert.equal(summary.failed,referenced?1:0);assert.equal(summary.r2OnlyReady,!referenced);
});
test('a missing storage row without a real source 404 is failed',async()=>{
 const {summary}=await run(f=>{f.input.live={objects:[]};f.io.head=async()=>{throw{status:404};};f.io.sourceMissing=async()=>false;});
 assert.equal(summary.failed,1);assert.equal(summary.sourceGone,0);
});
test('an object referenced after the inventory blocks unless it is certified and hash-verified on R2',async()=>{
 for(const certified of [false,true]){
  const {summary}=await run(f=>{f.input.live={objects:[object(),object('owner/new/0.jpg')]};if(certified)f.input.certificates.set('owner/new/0.jpg',{bytes:10,sha256:sha});});
  assert.equal(summary.liveReferencedOutsideInventory,1);assert.equal(summary.liveUnverified,certified?0:1);assert.equal(summary.r2OnlyReady,certified);
 }
});
test('a source confirmation outage fails closed',async()=>{
 const {summary}=await run(f=>{f.input.live={objects:[]};f.io.head=async()=>{throw{status:404};};f.io.sourceMissing=async()=>{throw Error('offline');};});
 assert.equal(summary.failedReasons['source-check-failed'],1);assert.equal(summary.r2OnlyReady,false);
});

test('uploaded live drafts stay primary-only while unuploaded reservations add no paths',async()=>{
 const f=fixture();f.input.draftPaths=[path];f.io.sourcePresent=async()=>true;f.io.head=()=>assert.fail('live staging must not require R2');
 const result=await reconcileR2(f.input,f.io);assert.equal(result.summary.primaryDrafts,1);assert.equal(result.summary.r2OnlyReady,true);
});

test('an R2-only canonical reference missing on R2 blocks the gate', async () => {
 const native='owner/new/0.jpg';
 const {summary,liveRows}=await run(f=>{
  f.input.live={...f.input.live,canonicalPaths:[path,native]};
  f.input.r2OnlySince='2026-12-14T12:00:00Z';
  f.io.head=async p=>{
   if(p===native)throw {status:404};
   return {bytes:10,type:'image/jpeg'};
  };
 });
 assert.equal(summary.liveReferencedOutsideInventory,1);
 assert.equal(summary.liveUnverified,1);
 assert.equal(summary.r2OnlyReady,false);
 assert.equal(liveRows[0].path,native);
});

test('only a nonempty image created on R2 after cutover can replace a missing certificate', async () => {
 const native='owner/new/card.png',cutover='2026-12-14T12:00:00Z';
 for(const [head,ready] of [
  [{bytes:12,type:'image/png',lastModified:'2026-12-14T13:00:00Z'},true],
  [{bytes:12,type:'image/png',lastModified:cutover},true],
  [{bytes:12,type:'image/png',lastModified:'2026-12-14T11:00:00Z'},false],
  [{bytes:0,type:'image/png',lastModified:'2026-12-14T13:00:00Z'},false],
  [{bytes:12,type:'application/json',lastModified:'2026-12-14T13:00:00Z'},false],
 ]){
  const {summary}=await run(f=>{
   f.input.live={...f.input.live,canonicalPaths:[path,native]};
   f.input.r2OnlySince=cutover;
   f.io.head=async p=>p===native?head:{bytes:10,type:'image/jpeg'};
  });
  assert.equal(summary.r2OnlyReady,ready);
  assert.equal(summary.liveR2Only,Number(ready));
 }
});

test('a primary object still needs a certificate and an R2-only object needs a cutover', async()=>{
 for(const primary of [true,false]){
  const late='owner/new/card.png';
  const {summary}=await run(f=>{
   f.input.live={...f.input.live,canonicalPaths:[path,late]};
   if(primary){f.input.live.objects=[object(),object(late)];f.input.r2OnlySince='2026-12-14T12:00:00Z';}
   f.io.head=async()=>({bytes:10,type:'image/png',lastModified:'2026-12-14T13:00:00Z'});
  });
  assert.equal(summary.liveUnverified,1);
  assert.equal(summary.r2OnlyReady,false);
 }
});

test('the old read-only exception admits exactly the reviewed missing paths',async()=>{
 const known='owner/old/mask.png',different='owner/different/mask.png';
 for(const [paths,returned,ready] of [
  [[known],[],true],
  [[known,different],[],false],
  [[different],[],false],
  [[known],[known],false],
 ]){
  const {summary,liveRows}=await run(f=>{
   f.input.knownMissing=[known];
   f.input.live={...f.input.live,canonicalPaths:[path,...paths]};
   f.input.r2OnlySince='2026-12-14T12:00:00Z';
   f.io.head=async key=>{
    if(key!==path&&!returned.includes(key))throw {status:404};
    return {bytes:10,type:'image/png',lastModified:'2026-12-14T13:00:00Z'};
   };
  });
  assert.equal(summary.knownMissingListMatched,ready);
  assert.equal(summary.r2OnlyReady,ready);
  if(ready)assert.equal(liveRows[0].outcome,'known-missing');
 }
});
