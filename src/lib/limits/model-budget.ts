import {AsyncLocalStorage} from 'node:async_hooks';
import type {SupabaseClient} from '@supabase/supabase-js';
type Identity={userId:string}|{postId:string};
type Budget={db:SupabaseClient;identity:Identity};
const scope=new AsyncLocalStorage<Budget>();
export function withModelBudget<T>(db:SupabaseClient,identity:Identity,run:()=>Promise<T>):Promise<T>{
 return scope.run({db,identity},run);
}
/** Every provider send (including retries) reserves before the network call. */
export async function beforeModelRequest():Promise<void>{
 const budget=scope.getStore();
 if(!budget)return; // Administrative scripts have no end-user request identity.
 let result:{data:unknown;error:unknown};
 try{
  const request='postId'in budget.identity
   ?budget.db.rpc('consume_anonymous_model_call',{p_post_id:budget.identity.postId})
   :budget.db.rpc('user_hit',{p_user_id:budget.identity.userId,p_route:'model'});
  result=await request.abortSignal(AbortSignal.timeout(5000));
 }catch{throw Object.assign(new Error('The analysis budget could not be checked.'),{status:503});}
 if(result.error||typeof result.data!=='boolean')throw Object.assign(new Error('The analysis budget could not be checked.'),{status:503});
 if(!result.data)throw Object.assign(new Error('Join to analyze another meal.'),{status:403});
}
