import 'server-only';
import {abortSignals} from '@/lib/cancellation';
import {createAdminClient} from '@/lib/supabase/admin';
import {readAttributedSharer} from '@/lib/sharing/attribution-server';
/** A previously consented real sharer may lead the list. Any server-registered
 * official UID, including an OFF account, is never a follow suggestion. */
export async function readOnboardingSharer(viewer:string,signal:AbortSignal){
 const budget=abortSignals.scope([signal],3000);
 try{budget.signal.throwIfAborted();const sharer=await readAttributedSharer(viewer,budget.signal);if(!sharer)return null;
  const{data,error}=await createAdminClient(budget.signal).from('official_example_accounts').select('user_id').eq('user_id',sharer.id).abortSignal(budget.signal).maybeSingle();
  budget.signal.throwIfAborted();if(error||data&&data.user_id!==sharer.id)throw Error('Shared suggestion could not be read');
  return data?null:sharer;
 }finally{budget.dispose();}
}
