import {PHOTO_SCREEN_PROMPT} from '@/lib/moderation/photo-safety';
import {photoInputDigest} from '@/lib/moderation/screened-photo';
import {recordScreenedPhotoInputs} from '@/lib/moderation/photo-screen-context';
import {ApiError} from '@/lib/worker/errors';
import schema from '@/lib/prompts/spark/remainder.schema.json';
import {remainderPrompt} from '@/lib/prompts/spark/remainder';
import {createResponseRetrying404} from '@/lib/meta/retry404';
import {MetaApiError} from '@/lib/meta/client';
import {requireStorableLeftovers,type RemainderEstimate} from '@/lib/pipeline/remainder-rule';
export interface RemainderInput {index:number;name:string;grams:number}
export async function readRemainder(photo:Uint8Array,items:RemainderInput[]):Promise<RemainderEstimate[]> {
 const input=Buffer.from(photo),inputDigest=photoInputDigest(input);
 const out=await createResponseRetrying404({model:'muse-spark-1.3',reasoning:{effort:'low'},instructions:remainderPrompt+'\n'+PHOTO_SCREEN_PROMPT,input:[{type:'message',role:'user',content:[{type:'input_text',text:items.map(item=>`${item.index} · ${item.name} · ${item.grams} grams`).join('\n')},{type:'input_image',image_url:`data:image/jpeg;base64,${input.toString('base64')}`}]}],text:{format:{type:'json_schema',name:'remainder',strict:true,schema}},max_output_tokens:4096});
 if(out.status!=='completed'||!out.outputText||out.refusal)throw new MetaApiError(500,'Not-eaten photo estimate did not finish.');
 let parsed:unknown;try{parsed=JSON.parse(out.outputText);}catch{throw new MetaApiError(500,'Invalid not-eaten photo estimate.');}
 const verdict=parsed as {matches_meal?:unknown;clear_photo?:unknown;photo_safety?:unknown};
 await recordScreenedPhotoInputs([inputDigest],verdict?.photo_safety);
 if(verdict?.matches_meal!==true||verdict?.clear_photo!==true)throw new ApiError(422,'','leftovers_photo_mismatch');
 const rows=(parsed as {items?:unknown})?.items;
 if(!Array.isArray(rows)||rows.length!==items.length)throw new MetaApiError(500,'Not-eaten photo omitted an item.');
 const seen=new Set<number>();
 for(const row of rows){
  const target=row&&Number.isInteger(row.index)?items.find(item=>item.index===row.index):undefined;
  if(!target||seen.has(row.index))throw new MetaApiError(500,'Invalid not-eaten photo item.');
  if(typeof row.remaining_grams==='number'&&Number.isFinite(row.remaining_grams)&&(row.remaining_grams<0||row.remaining_grams>target.grams))throw new ApiError(422,'','leftovers_photo_mismatch');
  if(typeof row.remaining_grams!=='number'||!Number.isFinite(row.remaining_grams)
   ||!(row.total_count===null||(Number.isInteger(row.total_count)&&row.total_count>0))||!(row.remaining_count===null||(Number.isInteger(row.remaining_count)&&row.remaining_count>=0))||!(row.unit===null||(typeof row.unit==='string'&&row.unit.trim().length>0&&row.unit.length<=32))
   ||(row.total_count!==null&&row.remaining_count!==null&&row.remaining_count>row.total_count))throw new MetaApiError(500,'Invalid not-eaten photo item.');
  requireStorableLeftovers(row.remaining_grams);
  seen.add(row.index);
 }
 return rows as RemainderEstimate[];
}
