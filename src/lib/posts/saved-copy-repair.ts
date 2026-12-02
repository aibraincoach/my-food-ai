import type {SupabaseClient} from '@supabase/supabase-js';
import {ioError} from '@/lib/worker/errors';
// Never let legacy saved JSON assert sheet provenance on a newly copied meal.
export async function clearSavedCopySheetIntake(admin:SupabaseClient,postId:string,userId:string):Promise<void>{
 const {error,status}=await admin.from('intake_logs').delete().eq('post_id',postId).eq('user_id',userId).eq('source','sheet');
 if(error)throw ioError('Copied sheet intake could not be cleared.',error,status);
}
