import assert from 'node:assert/strict';
export const MAX_COPY_BATCH=400;
/** Plan one bounded chunk from a sealed private inventory. No I/O or mutation. */
export function planR2CopyBatch(entries,{now=Date.now(),windowMs=2*60*60*1000,limit=MAX_COPY_BATCH,createOnlyWritersLive=false}={}){
 assert.equal(createOnlyWritersLive,true,'Create-only writers must be deployed before planning certification');
 assert.ok(Array.isArray(entries)&&entries.length<=100000,'Inventory too large for one planning pass');assert.ok(Number.isInteger(limit)&&limit>=1&&limit<=MAX_COPY_BATCH,'Copy batch limit must be 1..400');assert.ok(Number.isFinite(now)&&Number.isFinite(windowMs)&&windowMs>=2*60*60*1000);
 const seen=new Set(),copy=[],deferred=[],unreferenced=[];
 for(const entry of entries){
  assert.ok(entry&&typeof entry.path==='string'&&entry.path.length<=1024&&!entry.path.includes('%')&&!/[\\\x00-\x1f\x7f]/.test(entry.path));const parts=entry.path.split('/');assert.ok(parts.length>1&&parts.every(p=>p&&p!=='.'&&p!=='..'),'Invalid media path');assert.ok(!seen.has(entry.path),'Duplicate source path');seen.add(entry.path);
  assert.ok(Number.isSafeInteger(entry.bytes)&&entry.bytes>=0&&/^[0-9a-f]{64}$/.test(entry.sha256),'Invalid source descriptor');assert.equal(typeof entry.referenced,'boolean');const changed=Date.parse(entry.modifiedAt);assert.ok(Number.isFinite(changed),'Source modification time required');
  if(!entry.referenced){unreferenced.push(entry);continue;}
  const signed=entry.lastSignedAt==null?null:Date.parse(entry.lastSignedAt);assert.ok(signed===null||Number.isFinite(signed),'Invalid signing time');
  // Missing signing history is explicit, not interpreted as proof no URL exists.
  const eligible=changed<now-windowMs&&(signed===null||signed<now-windowMs);
  if(!eligible||copy.length>=limit){deferred.push(entry);continue;}
  copy.push({...entry,eligibilityReason:signed===null?'age-only; signing history unavailable':'source and last signing older than window'});
 }
 return{copy,deferred,unreferenced,counts:{copy:copy.length,deferred:deferred.length,unreferenced:unreferenced.length,copyBytes:copy.reduce((n,e)=>n+e.bytes,0)}};
}
