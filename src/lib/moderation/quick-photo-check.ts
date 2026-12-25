import {createResponse} from '@/lib/meta/client';
import {hasModelBudget} from '@/lib/limits/model-budget';
import {abortSignals} from '@/lib/cancellation';
import {PHOTO_SAFETY_VALUES,PHOTO_SCREEN_PROMPT} from './photo-safety';
const QUICK_CHECK_MS=5_000;
/** #2019, on trial: the safety question alone, asked beside the food answer. Its answer is only recorded, as a
 * 'photo_check' model call. It decides nothing, opens no photo and fails no meal; the food answer still does the screening. */
export async function tryQuickPhotoCheck(photos:readonly Uint8Array[],stop?:AbortSignal):Promise<void>{
 // A first-meal guest has few model calls, and all of them are for the meal.
 if(!photos.length||hasModelBudget())return;
 const budget=abortSignals.scope(stop?[stop]:[],QUICK_CHECK_MS);
 try{
  await createResponse({model:'muse-spark-1.3',reasoning:{effort:'minimal'},instructions:PHOTO_SCREEN_PROMPT,
   input:[{type:'message',role:'user',content:photos.map(photo=>({type:'input_image',image_url:`data:image/jpeg;base64,${Buffer.from(photo).toString('base64')}`}))}],
   text:{format:{type:'json_schema',name:'photo_check',strict:true,schema:{type:'object',additionalProperties:false,required:['photo_safety'],properties:{photo_safety:{type:'string',enum:[...PHOTO_SAFETY_VALUES]}}}}},
   max_output_tokens:2000},{signal:budget.signal});
 }catch{/* The failed call is on record with its reason. The meal goes on. */}
 finally{budget.dispose();}
}
