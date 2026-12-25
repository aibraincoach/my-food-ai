import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {DRINK_TILES,TILE_SIZES} from '@/lib/intake/intake';
import {TEA_REFERENCES} from '@/lib/intake/tea-references';
import {parseDrinkInput,resolveDrinkFacts,type DrinkInput} from '@/lib/intake/post-drink';

export function savedTileInput(value:unknown):DrinkInput|null{
 if(!value||typeof value!=='object')return null;
 const row=value as {label?:unknown;ml?:unknown};
 if(typeof row.label!=='string'||typeof row.ml!=='number'||!Number.isInteger(row.ml))return null;
 for(let tile=0;tile<DRINK_TILES.length;tile++){
  if(!TILE_SIZES[tile].some(size=>size.ml===row.ml))continue;
  const variants=DRINK_TILES[tile].id==='tea-black'?Object.keys(TEA_REFERENCES):[undefined];
  for(const tea_id of variants){const input=parseDrinkInput({tile,ml:row.ml,...(tea_id?{tea_id}:{})});
   if(input&&(input.label===row.label||DRINK_TILES[tile].id==='tea-black'&&tea_id==='tea-black'&&row.label===`Tea, ${TILE_SIZES[tile].find(size=>size.ml===row.ml)!.word}`))return input;
  }
 }
 return null;
}
type RepairItem={id:string;name:string;nutrition:{micronutrients?:unknown}|null};
type RepairSnapshot={version:string;eaten_at:string;servings:number;items:RepairItem[]};
function repairError(message:string,error:{code?:string},status?:number){return Object.assign(ioError(message,error,status),{code:error.code});}
export async function repairSavedCopy(admin:SupabaseClient,postId:string,userId:string,sheets:unknown[]):Promise<void>{
 if(sheets.length>1)throw Error('A saved copy can have only one sheet drink.');
 // Read canonical SQL JSON so every current item/portion/nutrition field is fenced
 // without timestamp or nested-relation serialization differences.
 const before=await admin.rpc('saved_copy_repair_snapshot',{p_post_id:postId,p_user_id:userId});
 if(before.error)throw repairError('Copied drink rows could not be verified.',before.error,before.status);
 if(!before.data)throw Object.assign(Error('Copied meal was removed.'),{code:'PT410'});
 const snapshot=before.data as RepairSnapshot,items=snapshot.items;
 // A drink that names no item is not on this meal; its probe and its write carry the same shorter intent.
 const labels=(entry:unknown)=>{const raw=entry as {label?:unknown},label=typeof raw?.label==='string'?raw.label:'';return [label,label.split(',')[0]];};
 const onMeal=sheets.filter(entry=>items.some(item=>labels(entry).includes(item.name)));
 if(onMeal.length<sheets.length)sheets=onMeal; // unchanged intent keeps its identity
 const args={p_post_id:postId,p_user_id:userId,p_before:snapshot,p_intent:sheets};
 const replay=await admin.rpc('repair_saved_copy',{...args,p_rows:null});
 if(replay.error)throw repairError('Copied drink repair could not be verified.',replay.error,replay.status);
 if(replay.data===true)return;
 const used=new Set<string>(),prepared=[];
 for(const entry of sheets){
  const matched=items.filter(item=>labels(entry).includes(item.name));
  const item=matched.length===1?matched[0]:null;
  if(!item||used.has(item.id))throw Error('Copied drink identity could not be verified.');used.add(item.id);
  const input=savedTileInput(entry);
  if(!input){prepared.push({post_item_id:item.id,name:item.name,nutrition:null,intake:null});continue;}
  // Complete every external lookup before any repair write. Unmapped
  // intake is represented explicitly; SQL strips only water/caffeine and mass.
  const facts=await resolveDrinkFacts(admin,input);
  prepared.push({post_item_id:item.id,name:item.name,nutrition:facts.nutrition,
   intake:{kind:input.kind,ml:input.ml,amount:input.kind==='water'?input.ml:Math.round(facts.caffeineMg),label:input.label}});
 }
 const result=await admin.rpc('repair_saved_copy',{...args,p_rows:prepared});
 if(result.error)throw repairError('Copied drink repair could not be committed.',result.error,result.status);
 if(result.data!==true)throw Error('Copied drink repair was not confirmed.');
}
