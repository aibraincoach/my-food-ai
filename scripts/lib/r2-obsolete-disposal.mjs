import assert from 'node:assert/strict';
import {referencedPathsSql} from './r2-references.mjs';
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const root=new RegExp('^'+uuid+'/'+uuid+'/');
export function disposalShapeAllowed(row){
 if(!root.test(row.path)||!Array.isArray(row.references)||row.references.length)return false;
 const tail=row.path.split('/').slice(2).join('/');
 const v1=/^[0-9]+[.]sharp-v1-[0-9]+[.]webp$/.test(tail),card=new RegExp('^cards/'+uuid+'/card[.]png$').test(tail);
 return ({obsolete_derivative:v1,draft:v1,restorable:v1||card,other_meal_object:/^masks\/[0-9]+[.]png$/.test(tail),other_account_object:card,orphan_candidate:/^[0-9]+[.]jpg$/.test(tail)})[row.class]===true;
}
// Extra history guards are intentionally conservative: false positives preserve bytes.
export function disposalInspectSql(){
 const refs=referencedPathsSql().trim().replace(/;$/,'');
 return `with referenced as (${refs}), selected as (select jsonb_array_elements_text(:'paths'::jsonb) path)
 select coalesce(json_agg(json_build_object('path',o.name,'id',o.id,'createdAt',o.created_at,'updatedAt',o.updated_at,'bytes',o.metadata->>'size',
 'deferredRecent',o.created_at is null or o.updated_at is null or greatest(o.created_at,o.updated_at)>now()-interval '24 hours' or exists(select 1 from public.jobs active where active.post_id::text=split_part(o.name,'/',2) and active.status in ('queued','running')),
 'referenced',exists(select 1 from referenced r where r.path=o.name)
 or exists(select 1 from public.posts p where strpos(to_jsonb(p)::text,o.name)>0 or (o.name like '%/cards/%' and strpos(to_jsonb(p)::text,split_part(o.name,'/',4))>0))
 or exists(select 1 from public.post_items i where strpos(to_jsonb(i)::text,o.name)>0)
 or exists(select 1 from public.jobs j where strpos(j.payload::text,o.name)>0)
 or (o.name ~ '/[0-9]+[.]jpg$' and exists(select 1 from auth.users u where u.id::text=split_part(o.name,'/',1)))
 )), '[]'::json) from storage.objects o join selected s on s.path=o.name where o.bucket_id='media';`;
}
export async function disposeObsoleteChunk(rows,{inspect,remove,record}){
 assert.ok(rows.length>0&&rows.length<=25);assert.equal(new Set(rows.map(r=>r.path)).size,rows.length);
 for(const row of rows)assert.ok(disposalShapeAllowed(row),'Unapproved disposal shape');
 const paths=rows.map(r=>r.path),live=new Map((await inspect(paths)).map(r=>[r.path,r]));
 for(const expected of rows){const actual=live.get(expected.path);if(!actual||actual.deferredRecent)continue;assert.equal(actual.referenced,false,'Referenced disposal candidate');for(const key of ['id','createdAt','updatedAt','bytes'])assert.equal(String(actual[key]),String(expected[key]),'Changed disposal candidate: '+key);}
 const deferred=rows.filter(r=>live.get(r.path)?.deferredRecent);
 const admitted=rows.filter(r=>!live.get(r.path)?.deferredRecent);
 // Inspection and storage removal are separate requests. The age floor, active-job
 // deferral and immutable row fence mitigate the window; there is no atomic reference lock.
 const existing=admitted.filter(r=>live.has(r.path));
 for(const row of deferred)await record({path:row.path,state:'deferred-recent'});
 for(const row of existing)await record({path:row.path,state:'started'});
 if(existing.length)await remove(existing.map(r=>r.path));
 assert.equal((await inspect(admitted.map(r=>r.path))).length,0,'Primary disposal read-back is not empty');
 for(const row of admitted)await record({path:row.path,state:live.has(row.path)?'removed':'already-absent'});
 return {removed:existing.length,alreadyAbsent:admitted.length-existing.length,deferredRecent:deferred.length};
}

export async function executeObsoleteDisposal(rows,deps){
 await deps.countGate();await deps.health();
 for(let index=0;index<rows.length;index+=25){
  if(index>0&&index%250===0)await deps.health();
  const result=await disposeObsoleteChunk(rows.slice(index,index+25),deps);
  deps.report?.({chunk:index/25,...result});await deps.pause();
 }
 await deps.health();
}
