import assert from 'node:assert/strict';
export const MAX_COPY_BATCH=400;
/** Plan one bounded chunk from a sealed private inventory. No I/O or mutation. */
export function planR2CopyBatch(entries,{now=Date.now(),windowMs=2*60*60*1000,limit=MAX_COPY_BATCH,createOnlyDeployment=null}={}){
 assert.ok(createOnlyDeployment&&/^[0-9a-f]{40}$/.test(createOnlyDeployment.revision)&&createOnlyDeployment.liveRevision===createOnlyDeployment.revision,'Verified create-only deployment required');
 const deployed=Date.parse(createOnlyDeployment.readyAt);assert.ok(Number.isFinite(deployed),'Deployment ready time required');
 assert.ok(Array.isArray(entries)&&entries.length<=100000,'Inventory too large for one planning pass');assert.ok(Number.isInteger(limit)&&limit>=1&&limit<=MAX_COPY_BATCH,'Copy batch limit must be 1..400');assert.ok(Number.isFinite(now)&&Number.isFinite(windowMs)&&windowMs>=2*60*60*1000);
 assert.ok(now>deployed+windowMs,'Outstanding overwrite capabilities may still be valid');
 const seen=new Set(),copy=[],deferred=[],unreferenced=[];
 for(const entry of entries){
  assert.ok(entry&&typeof entry.path==='string'&&entry.path.length<=1024&&!entry.path.includes('%')&&!/[\\\x00-\x1f\x7f]/.test(entry.path));const parts=entry.path.split('/');assert.ok(parts.length>1&&parts.every(p=>p&&p!=='.'&&p!=='..'),'Invalid media path');assert.ok(!seen.has(entry.path),'Duplicate source path');seen.add(entry.path);
  assert.ok(Number.isSafeInteger(entry.bytes)&&entry.bytes>=0&&/^[0-9a-f]{64}$/.test(entry.sha256),'Invalid source descriptor');assert.equal(typeof entry.referenced,'boolean');const changed=Date.parse(entry.modifiedAt);assert.ok(Number.isFinite(changed),'Source modification time required');
  if(!entry.referenced){unreferenced.push(entry);continue;}
  const eligible=changed<now-windowMs;
  if(!eligible){deferred.push(entry);continue;}
  copy.push({...entry,eligibilityReason:'source older than window; verified create-only deployment exceeds capability lifetime'});
 }
 copy.sort((a,b)=>Date.parse(a.modifiedAt)-Date.parse(b.modifiedAt)||(a.path<b.path?-1:a.path>b.path?1:0));
 deferred.push(...copy.splice(limit));
 return{copy,deferred,unreferenced,counts:{copy:copy.length,deferred:deferred.length,unreferenced:unreferenced.length,copyBytes:copy.reduce((n,e)=>n+e.bytes,0)}};
}
