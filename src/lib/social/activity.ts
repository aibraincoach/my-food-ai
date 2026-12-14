import 'server-only';
import type {SupabaseClient} from '@supabase/supabase-js';

export type MealActivity = {
  kind: 'like' | 'reply';
  post_id: string;
  reply_id: string | null;
  actor_handle: string;
  occurred_at: string;
  other_likes: number;
  reply_body: string | null;
};

export async function readMealActivity(db: SupabaseClient): Promise<MealActivity[]> {
  const {data,error}=await db.rpc('read_meal_activity');
  if(error||!Array.isArray(data)||data.length>50)throw Error('Meal activity unavailable');
  return data;
}
