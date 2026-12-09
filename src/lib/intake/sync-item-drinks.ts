import {workerDeadlineSignal} from '@/lib/worker/budget';
import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';
import {getCurrentItems,toNumber} from '@/lib/nutrition/totals';
import {ioError} from '@/lib/worker/errors';
import {drinksFromItems,isDrinkItem} from './drinks-from-items';

export async function syncItemDrinks(db: SupabaseClient, postId: string, signal?:AbortSignal): Promise<void> {
  const deadline=workerDeadlineSignal(signal);
  deadline?.throwIfAborted();
  const items = await getCurrentItems(db, postId, { requireNutrition: true });
  const projected:typeof items=[];
  for(const item of items){
    // Existing copies/retained rows also keep their fluid at regeneration. Read
    // their exact selected record; a missing pair never becomes a1:1 fallback.
    if(isDrinkItem(item)&&!/(?:^|[\s(])\d+(?:\.\d+)?\s*ml\b/i.test(item.portion_text??'')
      &&toNumber(item.portion_grams)>0&&/^[1-9]\d*$/.test(item.source_ref??'')){
      try{
      const {getFoodById}=await import('@/lib/fdc/client');
      const {resolveMatchedDrinkNutrition}=await import('@/lib/fdc/drink-volume-nutrition');
      const food=await getFoodById(db,Number(item.source_ref),deadline,{requireDeclaredPortions:true});
      const resolved=await resolveMatchedDrinkNutrition(db,food,item.name,item.portion_text,toNumber(item.portion_grams),null,deadline,item.food_category);
      if(resolved){projected.push({...item,portion_text:resolved.portionText});continue;}
      }catch(error){
       deadline?.throwIfAborted();
       if(error instanceof Error&&error.name==='AbortError')throw error;
       // Density is optional; existing caffeine/alcohol facts remain authoritative.
      }
    }
    projected.push(item);
  }
  deadline?.throwIfAborted();
  const { error, status } = await db.rpc('sync_item_drinks', { p_post_id: postId, p_rows: drinksFromItems(projected).map(row => ({ post_item_id: row.post_item_id, kind: row.kind, amount: row.amount, ml: row.ml, label: row.label })) });
  if (error) throw ioError('Drink records could not be saved.', error, status);
}
