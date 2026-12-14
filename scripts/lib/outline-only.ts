import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {isOutlineCommitOutcomeUnknown} from './outline-sql.mjs';
import {isUuid,itemBox} from '../../src/lib/posts/items';
import type {NamedRegion} from '../../src/lib/pipeline/analyze';

export type OutlineItem={id:string;name:string;mask_path:string|null;box:unknown};
export type OutlineSnapshot={postId:string;ownerId:string;status:string;identifyHost:string;foodFingerprint:string;revisionFingerprint:string;itemCount:number;storedCalories:number|null;items:OutlineItem[]};
export type ApprovedOutlinePair={postId:string;itemId:string;regionIndex:number};
export type OutlineMatch={itemId:string;regionIndex:number;match:'exact'|'normalized'};
export type OutlinePatch={itemId:string;box:NonNullable<ReturnType<typeof itemBox>>;maskPath:string};
const key=(name:string)=>name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');

/** No fuzzy food guesses: an ambiguous or absent name stays unmatched. */
export function matchOutlineRegions(items:readonly OutlineItem[],regions:readonly NamedRegion[]){
 const eligible=items.filter(i=>i.mask_path===null),usedItems=new Set<string>(),usedRegions=new Set<number>(),matches:OutlineMatch[]=[];
 for(const mode of ['exact','normalized'] as const){
  for(const region of regions){
   if(!region.item||usedRegions.has(region.index))continue;
   const name=mode==='exact'?region.item.name:key(region.item.name);if(!name)continue;
   if(items.filter(i=>key(i.name)===key(region.item!.name)).length!==1)continue;
   const candidates=eligible.filter(i=>!usedItems.has(i.id)&&(mode==='exact'?i.name:key(i.name))===name);
   const alternatives=regions.filter(r=>r.item&&!usedRegions.has(r.index)&&(mode==='exact'?r.item.name:key(r.item.name))===name);
   if(candidates.length!==1||alternatives.length!==1)continue;
   matches.push({itemId:candidates[0].id,regionIndex:region.index,match:mode});usedItems.add(candidates[0].id);usedRegions.add(region.index);
  }
 }
 return{matches,unmatched:eligible.filter(i=>!usedItems.has(i.id)).map(i=>({itemId:i.id,name:i.name,reason:'No unambiguous identified region with the same name'}))};
}

/** Hashes cover the original model region index/name/box and the exact human
 * mapping bytes. Execute consumes these frozen regions, never another SAM run. */
export function readApprovedOutlineExecution(planText:string,planSHA:string,mappingText:string,mappingSHA:string){
 const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
 assert.match(planSHA,/^[a-f0-9]{64}$/);assert.match(mappingSHA,/^[a-f0-9]{64}$/);
 assert.equal(hash(planText),planSHA,'Approved dry plan changed (region names/boxes included)');
 assert.equal(hash(mappingText),mappingSHA,'Approved mapping changed');
 const plan=JSON.parse(planText),document=JSON.parse(mappingText);assert.equal(plan.version,1);assert.equal(document.approvedBy,'plan-planner@myfoodai');
 validateApprovedPairs(document.pairs);const mapping:ApprovedOutlinePair[]=document.pairs;
 if(Array.isArray(document.rejected))for(const row of document.rejected)assert.ok(!mapping.some(p=>p.postId===row.postId&&p.itemId===row.itemId),'Rejected item is present in mapping');
 return{plan,mapping};
}
function validateApprovedPairs(value:unknown):asserts value is ApprovedOutlinePair[]{
 assert.ok(Array.isArray(value)&&value.length<=100,'Expected bounded approved mapping');
 const items=new Set<string>(),regions=new Set<string>();
 for(const row of value){assert.ok(row&&typeof row==='object'&&isUuid(row.postId)&&isUuid(row.itemId)&&Number.isInteger(row.regionIndex)&&row.regionIndex>=0,'Invalid approved pair');
 const item=row.postId+'/'+row.itemId,region=row.postId+'/'+row.regionIndex;assert.ok(!items.has(item)&&!regions.has(region),'Approved mapping must be one-to-one');items.add(item);regions.add(region);}
}

export async function executeOutlinePlan(plan:{before:OutlineSnapshot;regions:NamedRegion[];matches:OutlineMatch[];unmatched:unknown[]},approvedMapping:readonly ApprovedOutlinePair[],deps:{
 read():Promise<OutlineSnapshot>;upload(regions:NamedRegion[]):Promise<void>;
 // Must lock/fence and check foodFingerprint INSIDE the same SQL transaction.
 commit(before:OutlineSnapshot,updates:OutlinePatch[]):Promise<OutlineSnapshot>;
 // Must inspect references before removing; a lost COMMIT ACK may have committed.
 cleanup(paths:string[]):Promise<void>;
}){
 validateApprovedPairs(approvedMapping);const before=plan.before,matches=approvedMapping.filter(m=>m.postId===before.postId),unmatched=before.items.filter(i=>i.mask_path===null&&!matches.some(m=>m.itemId===i.id)).map(i=>({itemId:i.id,name:i.name,reason:'Not in approved mapping'}));assert.ok(isUuid(before.postId)&&isUuid(before.ownerId));assert.equal(before.status,'ready');assert.equal(before.identifyHost,'openai');
 assert.equal(new Set(matches.map(m=>m.itemId)).size,matches.length,'Repeated existing item');
 assert.equal(new Set(plan.regions.map(r=>r.index)).size,plan.regions.length,'Repeated region');
 for(const match of matches)assert.ok(before.items.some(i=>i.id===match.itemId&&i.mask_path===null)&&plan.regions.some(r=>r.index===match.regionIndex&&r.item),'Approved pair is outside existing unmasked items or dry regions');
 const current=await deps.read();assert.equal(current.foodFingerprint,before.foodFingerprint,'Meal nutrition changed since planning');assert.equal(current.revisionFingerprint,before.revisionFingerprint,'Meal revision changed since planning');assert.equal(current.status,before.status,'Meal status changed');
 if(!matches.length)return{changed:0,before,after:current,unmatched};
 const selected=matches.map(match=>structuredClone(plan.regions.find(r=>r.index===match.regionIndex)!)),originalPaths=new Set(selected.map(r=>r.maskPath));
 try{
  await deps.upload(selected);
  const updates=matches.map((match,index)=>{const region=selected[index],box=itemBox(region.box);assert.ok(box,'Invalid outline box');assert.ok(region.maskPath.startsWith(before.ownerId+'/'+before.postId+'/masks/')&&!originalPaths.has(region.maskPath),'A fresh versioned mask path is required');return{itemId:match.itemId,box,maskPath:region.maskPath};});
  const after=await deps.commit(before,updates);
  assert.equal(after.foodFingerprint,before.foodFingerprint,'Atomic outline write changed nutrition');assert.equal(after.itemCount,before.itemCount);assert.equal(after.storedCalories,before.storedCalories);assert.equal(after.status,before.status);
  return{changed:updates.length,before,after,unmatched};
 }catch(error){
  // A killed psql can leave COMMIT in flight. A plain reference read could
  // race that commit, so never delete anything on an unknown acknowledgement.
  if(isOutlineCommitOutcomeUnknown(error))throw error;
  const fresh=selected.map(r=>r.maskPath).filter(p=>!originalPaths.has(p));
  if(fresh.length)try{await deps.cleanup(fresh);}catch(cleanupError){throw new AggregateError([error,cleanupError],'Outline operation needs reference-safe cleanup verification');}
  throw error;
 }
}
