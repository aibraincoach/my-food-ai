import {userMediaStore} from '@/lib/media/store/supabase';
import {encodeCollectionCursor,type CollectionCursor} from './collection-cursor';
import {getCurrentItems} from '@/lib/nutrition/totals';
import {enqueueRetry} from '@/lib/posts/retry';
import {repairSavedCopy} from './saved-copy-repair';
import {smallFeedPhotoUrl} from '@/lib/posts/feed-photo-url';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import {CopyOperationError,copyOperation} from './copy-operation';
import { syncItemDrinks, drinksFromItems } from '@/lib/intake/drinks-from-items';
import type { SupabaseClient } from '@supabase/supabase-js';
import {saveCaptureZone,CaptureZoneConflictError} from '@/lib/pipeline/capture-zone';
import { renderResultsCard } from '@/lib/pipeline/results-card';
import { validEatenAt } from './eaten-at';
export type SavedNutrition = {calories:number|null;protein_g:number|null;carbs_g:number|null;fat_g:number|null;food_category?:string|null;micronutrients?:import('@/lib/nutrition/totals').StoredNutrient[]};
export type SavedItem = {name:string;portion_grams:number|null;portion_text:string|null;nutrition:SavedNutrition};
export type SavedDrink = {kind:"water"|"caffeine";amount:number|null;ml:number|null;label:string|null;source?:"sheet"|"item";item_name?:string|null};
export type SavedMeal = {id:string;name:string;source_post_id:string|null;items:SavedItem[];drinks?:SavedDrink[];last_logged_at:string|null;thumbnail?:string|null};
export function savedName(value:unknown):string {
 if(typeof value!=='string'||!value.trim()||value.trim().length>80||value.includes('\0'))throw new CaptureFailureError({code:"route_580d430e99ac"});
 return value.trim();
}
export const SAVED_PAGE_SIZE=12;
export type SavedPage={meals:SavedMeal[];next:string|null};
export async function listSaved(db:SupabaseClient,userId:string,cursor?:CollectionCursor,search=''):Promise<SavedPage> {
 let query=db.from('saved_meals').select('id,name,source_post_id,items,drinks,last_logged_at,created_at').eq('user_id',userId).order('created_at',{ascending:false}).order('id',{ascending:false});
 if(cursor)query=query.or(`created_at.lt.${cursor.at},and(created_at.eq.${cursor.at},id.lt.${cursor.id})`);
 if(search)query=query.ilike('name','%'+search.replace(/[\\%_]/g,char=>'\\'+char)+'%');
 const {data,error}=await query.limit(SAVED_PAGE_SIZE+1);
 if(error)throw new CaptureFailureError({code:"route_f113aa0fb999"});
 const all=data??[],rows=all.slice(0,SAVED_PAGE_SIZE);
 const ids=rows.map(row=>row.source_post_id).filter((id):id is string=>typeof id==='string');
 const firstMedia=new Map<string,{id:string;post_id:string;storage_path:string;kind:string;photo_secret?:string|null}>();
 if(ids.length){
  const {data:media,error:mediaError}=await db.from('post_media').select('id,post_id,storage_path,kind,photo_secret').in('post_id',ids).order('position');
  if(mediaError)throw new CaptureFailureError({code:"route_31241db47d6f"});
  for(const entry of media??[])if(!firstMedia.has(entry.post_id))firstMedia.set(entry.post_id,entry);
 }
 const paths=[...new Set([...firstMedia.values()].filter(entry=>entry.kind==='card').map(entry=>entry.storage_path))];
 const urls=new Map<string,string>();
 if(paths.length){const signed=await userMediaStore(db,userId).signGetMany(paths,3600);if(signed.error)throw new CaptureFailureError({code:"route_2a211b374d22"});for(const entry of signed.data??[])if(entry.path&&entry.signedUrl)urls.set(entry.path,entry.signedUrl);}
 const meals=rows.map(row=>{const media=firstMedia.get(row.source_post_id);const thumbnail=media?.kind==='photo'?smallFeedPhotoUrl(userId,media.post_id,media.id):media?urls.get(media.storage_path)??null:null;const{created_at,...meal}=row;void created_at;return {...meal,thumbnail} as SavedMeal;});
 const last=rows.at(-1);return{meals,next:all.length>SAVED_PAGE_SIZE&&last?encodeCollectionCursor({at:last.created_at,id:last.id}):null};
}
export async function savedForSource(db:SupabaseClient,userId:string,postId:string):Promise<string|null>{
 const{data,error}=await db.from('saved_meals').select('id').eq('user_id',userId).eq('source_post_id',postId).order('created_at',{ascending:false}).limit(1).maybeSingle();if(error)throw new CaptureFailureError({code:'route_f113aa0fb999'});return data?.id??null;
}
export async function savePost(admin:SupabaseClient,postId:string,userId:string) {
 const {data:post,error:postError}=await admin.from('posts').select('caption,status').is('deleted_at',null).eq('id',postId).eq('user_id',userId).maybeSingle();
 if(postError||!post)throw new CaptureFailureError({code:"route_6798c08ac231"});
 if(post.status!=='ready')throw Object.assign(new CaptureFailureError({code:"route_c3a1756aac70"}),{code:'42501'});
 const current=await getCurrentItems(admin,postId,{requireNutrition:true});
 if(!current.length)throw new CaptureFailureError({code:"route_8181b1c27406"});
 const name=(post.caption.trim()||current[0].name||'Meal').slice(0,80);
 const full=await admin.from('item_nutrition').select('*').in('post_item_id',current.map(item=>item.id));
 if(full.error)throw new CaptureFailureError({code:'error_0795a0b4a0a6'});
 const byId=new Map<string,Record<string,unknown>>((full.data??[]).map((row:Record<string,unknown>)=>[String(row.post_item_id),row]));
 const items=current.map(item=>{
  const row=byId.get(item.id);if(!row)throw new CaptureFailureError({code:'error_0795a0b4a0a6'});
  const nutrition={...row};delete nutrition.post_item_id;
  return {name:item.name,portion_grams:item.portion_grams,portion_text:item.portion_text,nutrition};
 });
 // Preserve server-read sheet intents; every copy revalidates label/allowed size through the tile writer.
 const originalSheet=await admin.from('intake_logs').select('kind,amount,ml,label,source').eq('post_id',postId).eq('user_id',userId).eq('source','sheet');
 if(originalSheet.error)throw new CaptureFailureError({code:'error_0795a0b4a0a6'});
 const drinks=originalSheet.data?.length?originalSheet.data:drinksFromItems(current).map(row=>({kind:row.kind,amount:row.amount,ml:row.ml,label:row.label,source:'item',item_name:current.find(item=>item.id===row.post_item_id)?.name??null}));
 const snapshot={user_id:userId,name,source_post_id:postId,items,drinks};
 const existing=await admin.from('saved_meals').select('id').eq('user_id',userId).eq('source_post_id',postId).maybeSingle();
 if(existing.error)throw new CaptureFailureError({code:"error_0795a0b4a0a6"});
 const update=(id:string)=>admin.from('saved_meals').update(snapshot).eq('id',id).eq('user_id',userId).select('id').maybeSingle();
 let result=existing.data?await update(existing.data.id):await admin.from('saved_meals').insert(snapshot).select('id').single();
 // The unique source index is partial, so PostgREST upsert cannot infer it.
 // One racing creator can insert first; update that same owned source snapshot.
 if(result.error?.code==='23505'){
  const raced=await admin.from('saved_meals').select('id').eq('user_id',userId).eq('source_post_id',postId).maybeSingle();
  if(raced.error||!raced.data)throw new CaptureFailureError({code:"error_0795a0b4a0a6"});
  result=await update(raced.data.id);
 }
 if(result.error||!result.data)throw new CaptureFailureError({code:"error_0795a0b4a0a6"});
 return {id:result.data.id,name};
}
export async function logMeal(db:SupabaseClient,admin:SupabaseClient,id:string,eatenAt:unknown,saved:boolean,timeZone:string,operationId:string,userId:string) {
 const time=validEatenAt(eatenAt);
 if(!time)throw new CopyOperationError("route_6572182f4064",400);
 let sheets:unknown[]=[];
 if(saved){
  const snapshot=await admin.from('saved_meals').select('drinks').eq('id',id).eq('user_id',userId).maybeSingle();
  if(snapshot.error||!snapshot.data||!Array.isArray(snapshot.data.drinks))throw new CaptureFailureError({code:'route_6798c08ac231'});
  sheets=snapshot.data.drinks.filter((row:{source?:unknown})=>row?.source==='sheet');
 }
 const data=await copyOperation(db,operationId,id,saved,time);
 if(typeof data!=='string')throw new CaptureFailureError({code:"route_35d40f66fffa"});
 try{await saveCaptureZone(admin,data,timeZone);}catch(error){if(error instanceof CaptureZoneConflictError)throw new CopyOperationError("route_4b150ec62015",409);throw error;}
 // The existing SQL copy commits before this request can repair sheet rows.
 // This interim visibility window is disclosed; #1524 removes it in SQL later.
 if(saved){
  try{await repairSavedCopy(admin,data,userId,sheets);await syncItemDrinks(admin,data);}
  catch(reason){
   const code=(reason as {code?:string})?.code;
   if(code==='PT410')throw new CopyOperationError('route_eae035551b2d',410);
   if(code==='PT409')throw new CopyOperationError('route_4b150ec62015',409);
   if(code==='42501')throw new CopyOperationError('route_6798c08ac231',404);
   const failed=await admin.from('posts').update({status:'failed',fail_reason:'Saved meal intake could not be verified.'}).eq('id',data).eq('user_id',userId).is('deleted_at',null).select('id').maybeSingle();
   if(!failed.error&&failed.data)await enqueueRetry(admin,{postId:data,userId,kind:'recompute',payload:{reason:'drink_sync',saved_copy_repair:true,owner_id:userId,saved_copy_sheets:sheets}});
   throw new CopyOperationError('copySaveFailed',503);
  }
 }else{try{await syncItemDrinks(admin,data);}catch{console.error('Copied meal hydration repair remains queued.');}}
 try{await renderResultsCard(admin,data,undefined,undefined,timeZone);}catch{console.error('Copied meal card repair remains queued.');}
 return {postId:data};
}
