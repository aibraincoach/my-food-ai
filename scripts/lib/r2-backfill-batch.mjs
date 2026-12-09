import assert from 'node:assert/strict';
import {BACKFILL_OBJECT_LIMIT,BACKFILL_BYTE_LIMIT,BACKFILL_MAX_OBJECT_BYTES} from './r2-backfill-limits.mjs';
export const MAX_COPY_BATCH=BACKFILL_OBJECT_LIMIT;
/** Advisory age selection from a complete private snapshot. No I/O, sleep or
 * certification. Caller-supplied deployment fields are consistency inputs only;
 * the executor's live immutable-source fence remains mandatory. */
export function planR2CopyBatch(entries,{now=Date.now(),windowMs=2*60*60*1000,limit=MAX_COPY_BATCH,createOnlyDeployment=null}={}){
 assert.ok(createOnlyDeployment&&/^[0-9a-f]{40}$/.test(createOnlyDeployment.revision)&&createOnlyDeployment.liveRevision===createOnlyDeployment.revision,'Consistent deployment descriptor required; not live proof');
 const deployed=Date.parse(createOnlyDeployment.readyAt);
 assert.ok(Number.isFinite(deployed),'Deployment ready time required');
 assert.ok(Array.isArray(entries)&&entries.length<=100000,'Inventory too large for one planning pass');
 assert.ok(Number.isInteger(limit)&&limit>=1&&limit<=MAX_COPY_BATCH,'Copy batch limit must be 1..25');
 assert.ok(Number.isFinite(now)&&Number.isFinite(windowMs)&&windowMs>=2*60*60*1000);
 assert.ok(now>deployed+windowMs,'Outstanding overwrite capabilities may still be valid');
 const seen=new Set(),eligible=[],copy=[],deferred=[],unreferenced=[],unsupported=[];
 for(const entry of entries){
  assert.ok(entry&&typeof entry.path==='string'&&entry.path.length<=1024&&!entry.path.includes('%')&&!/[\\\x00-\x1f\x7f]/.test(entry.path));
  const parts=entry.path.split('/');
  assert.ok(parts.length>1&&parts.every(p=>p&&p!=='.'&&p!=='..'),'Invalid media path');
  assert.ok(!seen.has(entry.path),'Duplicate source path');seen.add(entry.path);
  assert.ok(Number.isSafeInteger(entry.bytes)&&entry.bytes>=0&&/^[0-9a-f]{64}$/.test(entry.sha256),'Invalid source descriptor');
  assert.equal(typeof entry.referenced,'boolean');
  const changed=Date.parse(entry.modifiedAt);assert.ok(Number.isFinite(changed),'Source modification time required');
  if(!entry.referenced){unreferenced.push(entry);continue;}
  if(entry.bytes<1||entry.bytes>BACKFILL_MAX_OBJECT_BYTES){unsupported.push({...entry,reason:'unsupported-object-size'});continue;}
  assert.ok(typeof entry.generation==='string'&&entry.generation.length>0&&entry.generation.length<=1024,'Source generation required');
  assert.ok(typeof entry.contentType==='string'&&/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(entry.contentType),'Supported content type required');
  assert.ok(entry.cacheControl===undefined||(typeof entry.cacheControl==='string'&&/^\d+$/.test(entry.cacheControl)&&Number.isSafeInteger(Number(entry.cacheControl))),'Supported cache metadata required');
  if(changed>=now-windowMs){deferred.push(entry);continue;}
  eligible.push({...entry,eligibilityReason:'age eligible; live source immutability fence still required'});
 }
 eligible.sort((a,b)=>Date.parse(a.modifiedAt)-Date.parse(b.modifiedAt)||(a.path<b.path?-1:a.path>b.path?1:0));
 let copyBytes=0;
 for(const entry of eligible){
  if(copy.length>=limit||copyBytes+entry.bytes>BACKFILL_BYTE_LIMIT){deferred.push(entry);continue;}
  copy.push(entry);copyBytes+=entry.bytes;
 }
 return{copy,deferred,unreferenced,unsupported,counts:{copy:copy.length,deferred:deferred.length,unreferenced:unreferenced.length,unsupported:unsupported.length,copyBytes}};
}
