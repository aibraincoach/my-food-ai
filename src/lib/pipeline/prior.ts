import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';

// Preserve the planned relative weights, normalized over available signals.
// Missing caption/photo/location must not penalize supported photo-only meals.
// The same-place rule lives in SQL (public.same_place, 0147); the row carries its answer.
export const PRIOR = {textWeight:0.5,photoWeight:0.3,placeWeight:0.2,hintThreshold:0.55} as const;
export function priorScore(row: { text_score: number | null; photo_score: number | null; same_place: boolean | null }): number {
  const signals = [[row.text_score, PRIOR.textWeight], [row.photo_score, PRIOR.photoWeight],
    [row.same_place === null ? null : row.same_place ? 1 : 0, PRIOR.placeWeight]];
  let score = 0, weight = 0;
  for (const [value, importance] of signals) {
    if (value === null || importance === null) continue;
    score += value * importance; weight += importance;
  }
  return weight ? score / weight : 0;
}
export async function findPrior(admin:SupabaseClient,postId:string):Promise<{hint:string}|null> {
 const {data,error,status}=await admin.rpc('meal_prior_candidates',{p_post_id:postId});
 if(error)throw ioError('Meal prior lookup failed.',error,status);
 const candidates=(data??[]).map((row:{post_id:string;text_score:number|null;photo_score:number|null;same_place:boolean|null})=>({...row,score:priorScore(row)}))
  .filter((row:{score:number})=>row.score>=PRIOR.hintThreshold).sort((a:{score:number},b:{score:number})=>b.score-a.score).slice(0,3);
 if(!candidates.length)return null;
 const {data:post,error:postError,status:postStatus}=await admin.from('posts').select('user_id').eq('id',postId).is('deleted_at',null).maybeSingle();
 if(postError)throw ioError('Current meal identity could not be read.',postError,postStatus);
 if(!post)return null;
 // The legacy candidate RPC includes deleted rows. Check each returned identity
 // before reading its items, with the same owner and ready-state boundary.
 const eligible=async(id:string)=>{
  const {data:source,error,status}=await admin.from('posts').select('id').eq('id',id).eq('user_id',post.user_id).eq('status','ready').is('deleted_at',null).maybeSingle();
  if(error)throw ioError('Prior meal availability could not be read.',error,status);
  return Boolean(source);
 };
 for(const candidate of candidates){
  if(!await eligible(candidate.post_id))continue;
  const {data:items,error:itemError,status:itemStatus}=await admin.from('post_items').select('name').eq('post_id',candidate.post_id).is('superseded_at',null).order('created_at');
  if(itemError)throw ioError('Prior meal names could not be read.',itemError,itemStatus);
  const names=(items??[]).map((item:{name:string})=>item.name).filter((name:string)=>typeof name==='string'&&name.trim());
  if(!names.length||!await eligible(candidate.post_id))continue;
  // Identity corrections may help identify the dish. Amounts and nutrition
  // belong to this meal: never read or copy another meal's corrected portions.
  return {hint:`Historical identity hints only (unconfirmed): this user previously identified a similar meal as ${names.join('; ')}. Use these names only when this meal's photo and caption support them. Determine all portions and nutrition from this meal; never assume any earlier quantity. A changed caption takes precedence.`};
 }
 return null;
}
