import {abortSignals} from '@/lib/cancellation';
import type {SupabaseClient} from '@supabase/supabase-js';
import {CopyOperationError,copyOperationFailure} from './copy-operation';
import {isDrinkItem} from '@/lib/intake/drinks-from-items';
import {isUuid} from './items';
import {savedTileInput} from './saved-copy-repair';
import {resolveFoodReference} from '@/lib/mext/resolve';
import {resolutionTrusted} from '@/lib/nutrition/resolution';
import {unavailableRef,parseUnavailable} from '@/lib/fdc/unavailable';
import {readMextFood} from '@/lib/mext/client';
import {getFoodById} from '@/lib/fdc/client';
import {resolveSavedRecord,trustedSavedSheet,unknownSavedDrink,type SavedRecordSource} from './trusted-saved-record';

type Item={name:string;portion_grams:number|null;portion_text:string|null;nutrition:Record<string,unknown>;resolved_drink?:boolean};
type Snapshot={id:string;name:string;source_post_id:string|null;items:Item[];drinks:unknown[]};
type ResolvedIntake={source:'sheet'|'item';item_index:number|null;kind:'water'|'caffeine'|'alcohol';ml:number;label:string;amount:number|null};
type Binding={operationId:string;sourceId:string;userId:string;eatenAt:string;timeZone:string};
// Dependencies are injected only by offline unit fixtures. Route callers use these defaults.
export async function resolveSavedCopy(snapshot:Snapshot,resolve:(input:NonNullable<ReturnType<typeof savedTileInput>>)=>Promise<{nutrition:Record<string,unknown>;caffeineMg:number}>,resolveItem?:(item:Item)=>ReturnType<typeof resolveSavedRecord>,sources:readonly SavedRecordSource[]=[]){
 if(!Array.isArray(snapshot.items)||!snapshot.items.length||!Array.isArray(snapshot.drinks))throw new Error('Invalid saved snapshot.');
 const items=structuredClone(snapshot.items),used=new Set<number>(),itemIntents=new Set<number>(),intake:ResolvedIntake[]=[];
 for(const entry of snapshot.drinks){
  if(!entry||typeof entry!=='object')throw new Error('Invalid saved drink intent.');
  const row=entry as {source?:unknown;label?:unknown;item_name?:unknown};
  // Item intents supply no amount, category or nutrient authority. Actual current
  // owned record rows drive those items below, including missing item intents.
  if(row.source==='item'){
   const name=typeof row.item_name==='string'?row.item_name:typeof row.label==='string'?row.label:'';
   const matches=items.map((item,index)=>({item,index})).filter(x=>x.item.name===name);const index=matches.length===1?matches[0].index:items.length===1?0:-1;
   if(index<0||itemIntents.has(index)||used.has(index))throw Error('Saved item drink identity is ambiguous.');itemIntents.add(index);continue;
  }
  if(row.source!=='sheet')throw new Error('Unknown saved drink source.');
  const label=typeof row.label==='string'?row.label:'',base=label.split(',')[0];
  const matches=items.map((item,index)=>({item,index})).filter(({item})=>item.name===label||item.name===base);
  const index=matches.length===1?matches[0].index:items.length===1?0:-1;
  if(index<0||used.has(index)||itemIntents.has(index))throw new Error('Saved drink identity is ambiguous.');
  used.add(index);
  const item=items[index],input=savedTileInput(entry);
  item.resolved_drink=true;
  item.portion_grams=null;item.portion_text=input?`${input.ml} ml`:null;
  if(!input){
   item.nutrition=unknownSavedDrink();
   continue;
  }
  const facts=await resolve(input);
  if(!Number.isFinite(facts.caffeineMg)||facts.caffeineMg<0)throw new Error('Drink facts are unavailable.');
  // Replace the complete drink nutrition, never merge saved macros/record identity.
  item.nutrition=facts.nutrition;
  const kind=input.kind==='water'||Math.round(facts.caffeineMg)===0?'water':'caffeine';
  intake.push({source:'sheet',item_index:null,kind,ml:input.ml,label:input.label,amount:kind==='water'?input.ml:Math.round(facts.caffeineMg)});
 }
 for(const [index,item]of items.entries())if(!used.has(index)&&(itemIntents.has(index)||isDrinkItem({name:item.name,food_category:null})||isDrinkItem({name:item.name,food_category:typeof item.nutrition.food_category==='string'?item.nutrition.food_category:null})||isDrinkItem({name:item.name,food_category:sources.filter(s=>s.name===item.name).length===1?sources.find(s=>s.name===item.name)?.food_category:null}))){
  if(!resolveItem)throw Error('Saved drink is missing a trusted current record.');
  const facts=await resolveItem(item);items[index]={...facts.item,resolved_drink:true};
  for(const row of facts.intake)intake.push({source:'item',item_index:index,kind:row.kind,ml:row.ml!,label:row.label,amount:row.amount});
 }
 return {items,intake};
}
export async function resolveFreshSavedRecord(admin:SupabaseClient,item:Item,signal:AbortSignal){
 // A detached snapshot is selection intent only. Run the same current matcher;
 // neither its captured source_ref nor its nutrient/resolution JSON is authority.
 const matched=await resolveFoodReference(admin,item.name,{kind:'usda-only'},'',signal);
 if(!matched.reference){
  if(!matched.unavailable)throw Error('Saved drink has no current resolution.');
  return resolveSavedRecord(item,[{id:'fresh',name:item.name,source_ref:unavailableRef(matched.unavailable),record_description:null,record_data_type:null,food_category:matched.unavailable.foodCategory,resolution:null}],()=>{throw Error('Unavailable record has no detail lookup');});
 }
 const selected=matched.reference,food=selected.source==='usda'?await getFoodById(admin,selected.food.fdcId,signal,{requireDeclaredPortions:true}):null;
 if(food&&selected.source==='usda'&&(food.description!==selected.food.description||food.dataType!==selected.food.dataType))throw Error('Fresh selected record identity changed.');
 const ref=selected.source==='usda'?String(selected.food.fdcId):`mext:${selected.food.foodNumber}`;
 const source:SavedRecordSource={id:'fresh',name:item.name,source_ref:ref,record_description:food?.description??null,record_data_type:food?.dataType??null,food_category:food?.foodCategory??null,resolution:matched.resolution};
 return resolveSavedRecord(item,[source],async()=>food!,selected.source==='mext'?async()=>selected.food:undefined);
}
export async function publishResolvedSavedCopy(db:SupabaseClient,admin:SupabaseClient,b:Binding):Promise<string>{
 const args={p_operation_id:b.operationId,p_source_id:b.sourceId,p_eaten_at:b.eatenAt,p_render_zone:b.timeZone};
 const prepared=await db.rpc('prepare_saved_copy_operation',args);
 if(prepared.error)copyOperationFailure(prepared.error.code);
 const data=prepared.data;
 if(!data||data.owner_id!==b.userId||data.operation_id!==b.operationId||data.source_id!==b.sourceId||typeof data.eaten_at!=='string'||Date.parse(data.eaten_at)!==Date.parse(b.eatenAt)||data.render_zone!==b.timeZone)throw new CopyOperationError('copySaveFailed',503);
 if(isUuid(data.post_id))return data.post_id; // Committed response-loss replay: no resolver call.
 let resolved;const deadline=abortSignals.scope([],8000),signal=deadline.signal;
 try{
  const sources:SavedRecordSource[]=Array.isArray(data.record_sources)?data.record_sources:[];
  resolved=await resolveSavedCopy(data.snapshot,input=>trustedSavedSheet(admin,input,signal),item=>{
   const named=sources.filter(source=>source.name===item.name);
   if(named.length>1)throw Error('Saved record authority is ambiguous.');
   const source=named[0];
   const canonicalPair=source&&typeof source.record_description==='string'&&Boolean(source.record_description.trim())&&typeof source.record_data_type==='string'&&Boolean(source.record_data_type.trim());
   const usable=source&&(parseUnavailable(source.source_ref)||resolutionTrusted(source.resolution,source.name,source.source_ref)&&(source.source_ref?.startsWith('mext:')||canonicalPair));
   // An absent/stale certificate is selection intent, never nutrient authority.
   // Once authority is usable, ambiguity/detail failures refuse; no catch-rematch.
   return usable?resolveSavedRecord(item,named,id=>getFoodById(admin,id,signal,{requireDeclaredPortions:true}),ref=>readMextFood(admin,ref,signal)):resolveFreshSavedRecord(admin,item,signal);
  },sources);
  signal.throwIfAborted();
 }
 catch{
  console.error('Saved copy resolution failed.',{reason:signal.aborted?'deadline':'refused'});
  throw new CopyOperationError('copySaveFailed',503);
 }
 finally{deadline.dispose();}
 const published=await admin.rpc('publish_resolved_saved_copy_operation',{...args,p_user_id:b.userId,p_snapshot:data.snapshot,p_record_sources:data.record_sources??[],p_version:data.version,p_items:resolved.items,p_intake:resolved.intake});
 if(published.error)copyOperationFailure(published.error.code);
 if(!isUuid(published.data))throw new CopyOperationError('copySaveFailed',503);
 return published.data;
}
