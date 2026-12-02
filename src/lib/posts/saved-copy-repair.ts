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
export async function clearSavedCopySheetIntake(admin:SupabaseClient,postId:string,userId:string):Promise<void>{
 const {error,status}=await admin.from('intake_logs').delete().eq('post_id',postId).eq('user_id',userId).eq('source','sheet');
 if(error)throw ioError('Copied sheet intake could not be cleared.',error,status);
}
export async function repairSavedCopy(admin:SupabaseClient,postId:string,userId:string,sheets:unknown[]):Promise<void>{
 await clearSavedCopySheetIntake(admin,postId,userId);
 if(!sheets.length)return;
 const post=await admin.from('posts').select('eaten_at').eq('id',postId).eq('user_id',userId).maybeSingle();
 const items=await admin.from('current_post_items').select('id,name,item_nutrition(micronutrients)').eq('post_id',postId);
 if(post.error||!post.data||items.error)throw Error('Copied drink rows could not be verified.');
 const used=new Set<string>(),validated=[];
 for(const entry of sheets){
  const raw=entry as {label?:unknown};const label=typeof raw?.label==='string'?raw.label:'';const base=label.split(',')[0];
  const matched=(items.data??[]).filter(item=>item.name===label||item.name===base);
  const item=matched.length===1?matched[0]:(items.data?.length===1?items.data[0]:null);
  if(!item||used.has(item.id))throw Error('Copied drink identity could not be verified.');used.add(item.id);
  const input=savedTileInput(entry);
  const portion=await admin.from('post_items').update({portion_text:input?`${input.ml} ml`:null,portion_grams:null}).eq('id',item.id).eq('post_id',postId);
  if(portion.error)throw ioError('Copied drink portion could not be saved.',portion.error,portion.status);
  if(!input){
   // Unknown intake contributes neither a synthetic drink nor food-water fallback.
   const n=Array.isArray(item.item_nutrition)?item.item_nutrition[0]:item.item_nutrition;
   const micronutrients=(Array.isArray(n?.micronutrients)?n.micronutrients:[]).filter((row:{nutrientId?:number})=>row.nutrientId!==1051&&row.nutrientId!==1057);
   const unknown=await admin.from('item_nutrition').update({micronutrients}).eq('post_item_id',item.id);
   if(unknown.error)throw ioError('Unknown copied intake could not be saved.',unknown.error,unknown.status);
   continue;
  }
  const facts=await resolveDrinkFacts(admin,input);
  const nutrition=await admin.from('item_nutrition').update(facts.nutrition).eq('post_item_id',item.id);
  if(nutrition.error)throw ioError('Verified copied drink nutrition could not be saved.',nutrition.error,nutrition.status);
  validated.push({user_id:userId,post_id:postId,source:'sheet',kind:input.kind,ml:input.ml,amount:input.kind==='water'?input.ml:Math.round(facts.caffeineMg),label:input.label,logged_at:post.data.eaten_at});
 }
 if(validated.length){const result=await admin.from('intake_logs').insert(validated);if(result.error)throw ioError('Verified copied intake could not be saved.',result.error,result.status);}
}
