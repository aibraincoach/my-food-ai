import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
import {rescalePortionNutrition} from '@/lib/nutrition/portion';
import {requireStoredNutrition,rescaleStoredAmounts,toNumber,type CurrentItem,type Numeric,type NutritionRow} from '@/lib/nutrition/totals';

// #1987: a rebuild starts from the analysis and replays what the person did since. Corrections are comments; everything
// typed on the meal itself (an amount, a name, a food added or removed, a product, the servings) is only a revision of
// post_items, written with source 'user'. This reads those revisions back as steps, in the order they were made.

export type HistoryRow=Omit<CurrentItem,keyof NutritionRow|'source_ref'|'micronutrients'>&{
 id:string;created_at:string;superseded_at:string|null;item_nutrition:NutritionRow|NutritionRow[]|null};
// handEdit: the note the app writes when something is typed on the meal itself; it is no reply to a correction.
export type ThreadComment={author:string;body:string;created_at:string;reverted_at?:string|null;handEdit?:boolean};
type Step={at:string;leftovers:boolean}&(
 |{kind:'edit';row:HistoryRow;prior:HistoryRow}
 |{kind:'add';row:HistoryRow}
 |{kind:'remove';prior:HistoryRow}
 |{kind:'servings';ratio:number});
export type HandEdits={steps:Step[];rows:HistoryRow[];thread:ThreadComment[];lineage:boolean;first:string|null};

const time=(value:string)=>Date.parse(value);
const same=(a:Numeric,b:Numeric)=>a==null||b==null?a==null&&b==null:toNumber(a)===toNumber(b);
const stored=(row:HistoryRow)=>(Array.isArray(row.item_nutrition)?row.item_nutrition[0]:row.item_nutrition)??null;
/** The rebuild can't place a change made by hand. The caller keeps the meal and tells the person; it is never a failed meal. */
export class HandEditStop extends Error{constructor(what:string){super(`A change made by hand could not be replayed, so the meal was kept as it is: ${what}.`);this.name='HandEditStop';}}
const stop=(what:string):never=>{throw new HandEditStop(what);};

export async function readItemHistory(admin:SupabaseClient,postId:string):Promise<HistoryRow[]>{
 const {data,error,status}=await admin.from('post_items').select('*,item_nutrition(*)').eq('post_id',postId).order('created_at').order('id');
 if(error)throw ioError('Original meal could not be read.',error,status);
 return (data??[]) as HistoryRow[];
}

// An operator re-match supersedes every row and writes its copy in one transaction, without an ancestor for most rows.
const operatorCopy=(rows:HistoryRow[],at:string)=>{const made=rows.filter(row=>row.created_at===at);
 return rows.some(row=>row.superseded_at===at)&&made.some(row=>row.source==='model'||!row.supersedes);};

// One transaction writes one revision, so its rows share created_at. A correction, a leftovers photo and a removal each
// write a model reply at that instant (#986); an operator revision writes none, or only the question it asked.
// base: the revision the rebuild starts from. analysed: the last analysis, for a rebuild from newly read photos.
export function startingRevision(rows:HistoryRow[],thread:ThreadComment[]):{base:string|null;analysed:string|null}{
 const model=rows.filter(row=>row.source==='model');
 const reply=thread.find(comment=>comment.author==='model')?.created_at??model[0]?.created_at??null;
 // A meal made from a product or a copy has no analysis: its own first rows are the start.
 const own=rows[0]&&rows[0].source==='user'&&(!reply||time(rows[0].created_at)<time(reply))?rows[0].created_at:null;
 const first=own??reply;
 if(!first)return {base:null,analysed:null};
 const replies=new Set(thread.filter(comment=>comment.author==='model').map(comment=>comment.created_at));
 const users=thread.filter(comment=>comment.author==='user');
 let base=first,analysed=first;
 for(const at of new Set(rows.map(row=>row.created_at))){
  const now=time(at);
  if(now<=time(first))continue;
  if(rows.some(row=>row.superseded_at===at)){
   if(replies.has(at)||!operatorCopy(rows,at))continue;
   const corrected=rows.some(row=>row.created_at===at&&(row.not_eaten_grams!=null||row.not_eaten_count_text!=null))
    ||users.some(comment=>time(comment.created_at)<now&&(!comment.reverted_at||time(comment.reverted_at)>now));
   if(!corrected)base=at;
  }else if(model.some(row=>row.created_at===at)){
   const earlier=rows.filter(row=>time(row.created_at)<now);
   if(!earlier.every(row=>row.superseded_at!=null&&time(row.superseded_at)<now))continue;
   // A reply here is the re-analysis's own question, unless a comment came after the old rows went: that is a correction.
   const emptied=Math.max(...earlier.map(row=>time(row.superseded_at!)));
   if(replies.has(at)&&users.some(comment=>time(comment.created_at)>emptied&&time(comment.created_at)<now))continue;
   base=analysed=at;
  }
 }
 return {base,analysed};
}

export function handEdits(rows:HistoryRow[],thread:ThreadComment[],since:string|null,lineage:boolean):HandEdits{
 const steps:Step[]=[];
 const result={steps,rows,thread,lineage,first:since};
 if(!since)return result;
 const byId=new Map(rows.map(row=>[row.id,row]));
 const replies=new Map(thread.filter(comment=>comment.author==='model').map(comment=>[comment.created_at,comment.body]));
 const times=[...new Set(rows.flatMap(row=>[row.created_at,...(row.superseded_at?[row.superseded_at]:[])]))]
  .filter(at=>time(at)>time(since)).sort((a,b)=>time(a)-time(b));
 // A rebuild and a leftovers photo write every food again, then stamp each old row a moment later than the new ones. A
 // food older than such a revision that ended after it began was replaced by it, not removed by hand. A rebuild that
 // left no food at all has only its reply, written as the last foods went.
 const replaced=(row:HistoryRow)=>rows.some(next=>next.source==='model'&&time(row.created_at)<time(next.created_at)&&time(next.created_at)<=time(row.superseded_at!));
 const emptied=(at:string)=>thread.some(comment=>comment.author==='model'&&!comment.handEdit&&time(at)-time(comment.created_at)>=0&&time(at)-time(comment.created_at)<1000)
  &&!rows.some(row=>time(row.created_at)<=time(at)&&(!row.superseded_at||time(row.superseded_at)>time(at)+1000));
 for(const at of times){
  const made=rows.filter(row=>row.created_at===at),gone=rows.filter(row=>row.superseded_at===at);
  if(!made.length&&(gone.every(replaced)||emptied(at)))continue;
  if(made.some(row=>row.source!=='user')||operatorCopy(rows,at))continue;
  // Whether the meal had its leftovers taken off when this was typed. A food added then carries no mark of its own.
  const leftovers=rows.some(row=>row.not_eaten_grams!=null&&time(row.created_at)<time(at)&&(!row.superseded_at||time(row.superseded_at)>=time(at)));
  // Changing the servings scales every food and says so in the same transaction.
  const servings=replies.get(at)?.match(/^Servings changed from (\d+(?:\.\d+)?) to (\d+(?:\.\d+)?)\./);
  if(servings){steps.push({kind:'servings',ratio:Number(servings[2])/Number(servings[1]),at,leftovers});continue;}
  if(!made.length){
   for(const prior of gone)steps.push({kind:'remove',prior,at,leftovers});
   continue;
  }
  for(const row of made){
   const prior=row.supersedes?byId.get(row.supersedes):undefined;
   if(row.supersedes&&!prior)stop(row.name);
   steps.push(prior?{kind:'edit',row,prior,at,leftovers}:{kind:'add',row,at,leftovers});
  }
 }
 return result;
}

const itemOf=(row:HistoryRow,nutrition:NutritionRow):CurrentItem=>({...row,...requireStoredNutrition(nutrition),id:row.id,source:'model',
 not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null} as unknown as CurrentItem);

/** Applies the steps to the foods being rebuilt. Foods keep the id of the row they came from through every correction. */
export function handEditReplay({rows,thread,lineage,first}:HandEdits,start:CurrentItem[]){
 const byId=new Map(rows.map(row=>[row.id,row]));
 // A row from history -> the food in the rebuild that it now is.
 const alias=new Map<string,string>();
 const dropped=new Set<string>();
 const parent=(row:HistoryRow):HistoryRow|undefined=>{
  if(row.supersedes)return byId.get(row.supersedes);
  if(!operatorCopy(rows,row.created_at))return undefined;
  const alike=(other:HistoryRow)=>other.name===row.name&&other.portion_text===row.portion_text&&same(other.portion_grams,row.portion_grams);
  const from=rows.filter(other=>other.superseded_at===row.created_at&&alike(other));
  return from.length===1&&rows.filter(other=>other.created_at===row.created_at&&alike(other)).length===1?from[0]:undefined;
 };
 const chain=(row:HistoryRow)=>{const out:HistoryRow[]=[];for(let at:HistoryRow|undefined=row;at&&!out.includes(at);at=parent(at))out.push(at);return out;};
 // Newly read photos give the foods new ids. Pair them with the old ones only where one name means one food on both sides.
 const analysed=rows.filter(row=>row.created_at===first);
 if(!lineage)for(const row of analysed){
  const now=start.filter(item=>item.name===row.name);
  if(now.length===1&&analysed.filter(other=>other.name===row.name).length===1)alias.set(row.id,now[0].id);
 }
 const find=(target:HistoryRow,items:CurrentItem[]):CurrentItem|null=>{
  const line=chain(target);
  for(const row of line){
   if(dropped.has(row.id))return null;
   const id=alias.get(row.id)??row.id,found=items.filter(item=>item.id===id);
   if(found.length===1)return found[0];
   if(found.length>1){const named=found.filter(item=>item.name===target.name);return named.length===1?named[0]:stop(target.name);}
   // The food was in the rebuild, and a kept correction took it out before this change to it.
   if(alias.has(row.id)||start.some(item=>item.id===id))return stop(target.name);
  }
  // No shared ancestor: a food that a correction, a photo or an earlier rebuild brought in. Match it by name among the
  // foods that no other food of that same revision already is.
  const root=line.at(-1)!;
  const taken=new Set(rows.filter(row=>row.created_at===root.created_at&&row.id!==root.id).flatMap(row=>chain(row).map(one=>alias.get(one.id)??one.id)));
  const named=items.filter(item=>!taken.has(item.id)&&(item.name===root.name||item.name===target.name));
  // Two foods of that revision with this name and no ancestor (one toast corrected into two slices) both fit one food here.
  const twins=rows.filter(row=>row.created_at===root.created_at&&row.name===root.name&&chain(row).length===1);
  if(named.length>1||(named.length===1&&twins.length>1))return stop(target.name);
  if(named.length===1){alias.set(root.id,named[0].id);return named[0];}
  if(!lineage){
   // Every food now in the photos is one of the other foods, so this one left with its photo.
   const known=new Set(alias.values());
   if(start.every(item=>known.has(item.id))){for(const row of line)dropped.add(row.id);return null;}
   return stop(target.name);
  }
  // It came in with a correction. If everything written since the reply before it is removed, it goes too, with its changes.
  const before=Math.max(...thread.filter(comment=>comment.author==='model'&&!comment.handEdit&&time(comment.created_at)<time(root.created_at)).map(comment=>time(comment.created_at)),-Infinity);
  const asked=thread.filter(comment=>comment.author==='user'&&time(comment.created_at)>before&&time(comment.created_at)<time(root.created_at));
  if(asked.length&&asked.every(comment=>comment.reverted_at)){for(const row of line)dropped.add(row.id);return null;}
  return stop(target.name);
 };
 // The numbers for a food the person named: this revision's, or a later one's when several edits shared one recompute.
 const numbers=(row:HistoryRow):{row:HistoryRow;nutrition:NutritionRow}=>{
  for(let at:HistoryRow|undefined=row;at&&at.name===row.name;){
   const nutrition=stored(at);if(nutrition)return {row:at,nutrition};
   const next:HistoryRow[]=rows.filter(other=>other.supersedes===at!.id);
   at=next.length===1?next[0]:undefined;
  }
  return stop(row.name);
 };
 return (step:Step,items:CurrentItem[]):CurrentItem[]=>{
  if(step.kind==='servings')return items.map(item=>{
   // Nothing of it was eaten: scaling nothing stays nothing, never an unknown number.
   if(item.portion_grams!=null&&toNumber(item.portion_grams)===0)return item;
   const ml=item.portion_grams==null?item.portion_text?.match(/^(\d+(?:\.\d+)?) ml$/):null;
   const round=(value:number)=>Math.round(value*step.ratio*100)/100;
   const grams=item.portion_grams==null?null:round(toNumber(item.portion_grams));
   const nutrition={...item,post_item_id:item.id} as unknown as NutritionRow;
   return {...item,...(grams===null?rescaleStoredAmounts(nutrition,1,step.ratio):rescalePortionNutrition(nutrition,item.portion_grams,grams)),
    portion_grams:grams,portion_text:ml?`${round(Number(ml[1]))} ml`:grams===null?item.portion_text:`${grams} g`} as CurrentItem;
  });
  if(step.kind==='add'){
   const from=numbers(step.row);
   return [...items,itemOf(step.row,from.row===step.row?from.nutrition:rescalePortionNutrition(from.nutrition,from.row.portion_grams,step.row.portion_grams,from.row.portion_text,step.row.portion_text))];
  }
  const target=find(step.prior,items);
  if(!target)return items;
  if(step.kind==='remove')return items.filter(item=>item!==target);
  const {row,prior}=step;
  alias.set(row.id,target.id);
  const kept={id:target.id,box:target.box,mask_path:target.mask_path,not_eaten_grams:target.not_eaten_grams??null,not_eaten_calories:target.not_eaten_calories??null,not_eaten_count_text:target.not_eaten_count_text??null};
  const replace=(next:CurrentItem)=>items.map(item=>item===target?{...next,...kept}:item);
  // A product's numbers come from its pack: the typed amount and those numbers stay exactly as stored.
  if(row.gtin&&stored(row))return replace(itemOf(row,stored(row)!));
  const typed=!same(row.portion_grams,prior.portion_grams);
  const grams=typed?row.portion_grams:target.portion_grams,text=typed?row.portion_text:target.portion_text;
  // Two quick edits share one recompute, so the one before may hold no numbers: compare with the last that does.
  const known=chain(prior).map(stored).find(nutrition=>nutrition!=null);
  const chosen=row.name!==prior.name||(stored(row)!=null&&known!=null&&stored(row)!.source_ref!==known.source_ref);
  // A new name: the numbers it got then, never a second lookup. Only an amount: the food's own numbers, scaled to it.
  // A drink that had only millilitres can't be scaled to grams, so it keeps the numbers stored with the typed amount.
  const from=chosen||(typed&&toNumber(target.portion_grams)<=0)?numbers(row):null;
  const nutrition=from
   ?rescalePortionNutrition(from.nutrition,from.row.portion_grams,grams,from.row.portion_text,text)
   :typed?rescalePortionNutrition({...target,post_item_id:target.id} as unknown as NutritionRow,target.portion_grams,grams,target.portion_text,text):null;
  if(!nutrition)return items;
  return replace({...target,...(from?{resolution:null,record_description:null,record_data_type:null,name_ja:null,food_category:null}:{}),...nutrition,
   name:chosen?row.name:target.name,portion_grams:grams,portion_text:text} as CurrentItem);
 };
}
