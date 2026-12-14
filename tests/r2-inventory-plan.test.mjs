// #1745 (Perplexity fc10fe6f): the dry-run planner copies only referenced
// objects of restorable meals, fills chunks to their exact limits, and fails
// closed on a bad snapshot.
import test from 'node:test';
import assert from 'node:assert/strict';
import {planInventory} from '../scripts/r2-inventory.mjs';
import {BACKFILL_BYTE_LIMIT, BACKFILL_MAX_OBJECT_BYTES, BACKFILL_OBJECT_LIMIT} from '../scripts/lib/r2-backfill-limits.mjs';
const at='2026-12-01T00:00:00Z';
const row=(path,o={})=>({path,bytes:'100',updatedAt:at,class:'live',references:['post_media'],...o});

test('copies referenced objects only, and none of an expired meal; the rest is counted by class',()=>{
  const {summary,classes,chunks}=planInventory({objects:[
    row('a/1/0.jpg'),
    row('a/1/0.feed.jpg',{class:'restorable',references:['feed']}),
    row('a/2/0.jpg',{class:'expired_meal'}),
    row('a/1/stray.jpg',{class:'other_meal_object',references:[]}),
    row('a/avatar/x/96.webp',{class:'other_account_object',references:[]}),
    row('a/3/old.webp',{class:'obsolete_derivative',references:[]}),
    row('z/q.jpg',{class:'orphan_candidate',references:[]}),
  ]});
  assert.deepEqual(chunks.flatMap(c=>c.paths),['a/1/0.jpg','a/1/0.feed.jpg']);
  assert.equal(summary.plannedObjects,2);assert.equal(summary.notCopied,5);
  assert.equal(summary.referenced,3);assert.equal(summary.unknown,4);
  assert.equal(classes.expired_meal.objects,1);assert.equal(classes.other_meal_object.objects,1);
});

test('zero-byte and oversized objects are counted, never planned; the size limit itself is allowed',()=>{
  const max=String(BACKFILL_MAX_OBJECT_BYTES);
  const {summary,chunks}=planInventory({objects:[row('z.jpg',{bytes:'0'}),row('big.jpg',{bytes:String(BACKFILL_MAX_OBJECT_BYTES+1)}),row('edge.jpg',{bytes:max})]});
  assert.equal(summary.zero,1);assert.equal(summary.oversized,1);
  assert.deepEqual(chunks.map(c=>c.paths),[['edge.jpg']]);
});

test('a chunk holds exactly the object limit, then a new one starts',()=>{
  const objects=Array.from({length:BACKFILL_OBJECT_LIMIT+1},(_,i)=>row(`a/1/${i}.jpg`));
  const {chunks}=planInventory({objects});
  assert.deepEqual(chunks.map(c=>c.paths.length),[BACKFILL_OBJECT_LIMIT,1]);
});

test('a chunk holds exactly the byte limit, and one byte more starts a new one',()=>{
  const part=BACKFILL_BYTE_LIMIT/4;assert.ok(part<=BACKFILL_MAX_OBJECT_BYTES);
  const fit=planInventory({objects:[1,2,3,4].map(i=>row(`a/${i}.jpg`,{bytes:String(part)}))});
  assert.deepEqual(fit.chunks.map(c=>c.bytes),[BACKFILL_BYTE_LIMIT]);
  const over=planInventory({objects:[1,2,3,4,5].map(i=>row(`a/${i}.jpg`,{bytes:String(i===5?1:part)}))});
  assert.deepEqual(over.chunks.map(c=>c.paths.length),[4,1]);
});

test('invalid sizes are counted and skipped',()=>{
  const {summary,chunks}=planInventory({objects:[row('a.jpg',{bytes:null}),row('b.jpg',{bytes:'-1'}),row('c.jpg',{bytes:'1.5'}),row('d.jpg')]});
  assert.equal(summary.invalidSize,3);assert.deepEqual(chunks.flatMap(c=>c.paths),['d.jpg']);
  assert.equal(summary.notCopied,3,'an invalid-size object is not copied, and the report says so');
  assert.equal(summary.plannedObjects+summary.notCopied,summary.objects,'every object is either planned or not copied');
});

test('objects changed after the freeze are counted; without a freeze time the count is null',()=>{
  const objects=[row('a.jpg'),row('b.jpg',{updatedAt:'2026-12-02T00:00:00Z'})];
  assert.equal(planInventory({objects},'2026-12-01T12:00:00Z').summary.updatedAfterFreeze,1);
  assert.equal(planInventory({objects}).summary.updatedAfterFreeze,null);
});

test('fails closed: a full bucket, a bad freeze time, a missing time or class',()=>{
  assert.throws(()=>planInventory({objects:Array.from({length:25001},(_,i)=>row(`${i}`))}),/Incomplete inventory/);
  assert.throws(()=>planInventory({}),/Incomplete inventory/);
  assert.throws(()=>planInventory({objects:[]},'not a time'),/Invalid freeze time/);
  assert.throws(()=>planInventory({objects:[row('a',{updatedAt:null})]}),/modification time/);
  assert.throws(()=>planInventory({objects:[row('a',{class:''})]}),/classification/);
});

// Planner 12-14 04:13Z (no fallback): R2 serves alone after cutover, so a live
// draft's uploads are copied; an expired draft's are not. r2-inventory.sql marks
// objects under an unpublished draft whose cleanup job has not run as 'live_draft'.
test('copies a live draft upload, not an expired one',()=>{
  const {summary,chunks}=planInventory({objects:[
    row('u/d1/0.jpg',{class:'draft',references:['live_draft']}),
    row('u/d1/0.feed.jpg',{class:'draft',references:['live_draft']}),
    row('u/d2/0.jpg',{class:'draft',references:[]}),
  ]});
  assert.deepEqual(chunks.flatMap(c=>c.paths),['u/d1/0.jpg','u/d1/0.feed.jpg']);
  assert.equal(summary.plannedObjects,2);assert.equal(summary.notCopied,1);
});

test('the inventory SQL marks only live drafts for copying',async()=>{
  const sql=(await import('node:fs')).readFileSync(new URL('../scripts/r2-inventory.sql',import.meta.url),'utf8');
  assert.match(sql,/\(j\.id is null or j\.status in \('queued','running'\)\) as live/);
  assert.match(sql,/left join public\.jobs j on j\.id = d\.cleanup_job_id\s+where not d\.published/);
  assert.match(sql,/coalesce\(i\.families, case when d\.live then array\['live_draft'\] end\) as families/);
});

test('referenced objects omitted for invalid sizes block R2-only readiness',()=>{
 const {summary}=planInventory({objects:[row('zero',{bytes:'0'}),row('huge',{bytes:String(BACKFILL_MAX_OBJECT_BYTES+1)}),row('bad',{bytes:null}),row('orphan',{bytes:'0',references:[]})]});
 assert.equal(summary.referencedNotCopied,3);
});
