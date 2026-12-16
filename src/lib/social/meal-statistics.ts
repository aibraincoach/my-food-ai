import 'server-only';
import {after} from 'next/server';
import {headers} from 'next/headers';
import type {SupabaseClient} from '@supabase/supabase-js';
import {abortSignals} from '@/lib/cancellation';
import {createAdminClient} from '@/lib/supabase/admin';

export type MealStatistics = {
  views: number;
  link_opens: number;
  likes: number;
  comments: number;
  new_followers: number;
};

export async function readMealStatistics(db: SupabaseClient, postId: string | null, thisWeek: boolean): Promise<MealStatistics | null> {
  const {data,error}=await db.rpc('read_meal_statistics',{p_post_id:postId,p_this_week:thisWeek});
  if(error||!Array.isArray(data)||data.length>1)throw Error('Meal statistics unavailable');
  const row=data[0];
  if(!row)return null;
  const {views,link_opens,likes,comments,new_followers}=row;
  if(![views,link_opens,likes,comments,new_followers].every(value=>Number.isSafeInteger(value)&&value>=0)){
    throw Error('Invalid meal statistics');
  }
  return {views,link_opens,likes,comments,new_followers};
}

// Unknown identity after an auth error is distinct from a signed-out visit.
export async function mealStatisticsViewer(db: SupabaseClient): Promise<string | null | undefined> {
  try {
    const {data,error}=await db.auth.getUser();
    return error&&error.name!=='AuthSessionMissingError'?undefined:data.user?.id??null;
  } catch {
    return undefined;
  }
}

// A router or browser prefetch renders a page ahead of time, and a client
// router refresh (root "refetch" state tree) or server action re-renders the
// current page; neither is a new view shown to a person.
function prefetchedRequest(): Promise<boolean> {
  const unavailable=(error?:unknown)=>{
    console.warn('Meal statistics request headers unavailable'+(error instanceof Error?': '+error.message:''));
    return false;
  };
  try {
    return headers().then(h=>{
      const tokens=(value:string|null)=>(value??'').toLowerCase().split(/[;,]/).map(v=>v.trim());
      const purpose=tokens(h.get('purpose')),secPurpose=tokens(h.get('sec-purpose'));
      if(h.get('next-router-prefetch')!==null||h.get('next-router-segment-prefetch')!==null
        ||purpose.includes('prefetch')||secPurpose.includes('prefetch')||secPurpose.includes('prerender')
        ||h.get('next-action')!==null)return true;
      const tree=h.get('next-router-state-tree');
      if(tree){
        try{
          const state=JSON.parse(decodeURIComponent(tree));
          if(Array.isArray(state)&&state[3]==='refetch')return true;
        }catch{}
      }
      return false;
    },unavailable);
  } catch (error) {
    return Promise.resolve(unavailable(error));
  }
}

// Count only admitted meal IDs from the serving handler. A rejected event
// never delays the page or changes whether the viewer can see the meal.
export function recordServedMeals(
  ids: string[],
  viewer: string | null | undefined | Promise<string | null | undefined>,
  kind: 'view' | 'link-open' | 'link-view' = 'view',
) {
  // The SQL event cap is 40 ids; dedupe and chunk so a large feed never drops the whole batch.
  const unique=[...new Set(ids)].filter(Boolean);
  if(!unique.length)return;
  const prefetched=prefetchedRequest();
  // A skipped prefetch must not leave a rejected viewer promise unhandled.
  void Promise.resolve(viewer).catch(()=>undefined);
  after(async()=>{
    try {
      if(await prefetched)return;
      const userId=await viewer;
      if(userId===undefined)return;
      for(let start=0;start<unique.length;start+=40){
        const admin=createAdminClient(abortSignals.timeout(2500));
        const {error}=await admin.rpc('record_meal_statistics',{
          p_post_ids:unique.slice(start,start+40),p_viewer_id:userId,p_view:kind!=='link-open',p_link_open:kind!=='view',
        });
        if(error)throw Error();
      }
    } catch {
      console.warn('Meal statistics unavailable');
    }
  });
}
