import {createClient} from '@/lib/supabase/server';
import {abortSignals} from '@/lib/cancellation';
import AnonymousMealSave from './AnonymousMealSave';
/** Resolve guest status independently so the ready result never waits on this prompt. */
export default async function AnonymousMealResult({ownerId}:{ownerId:string}){
 const db=await createClient(abortSignals.timeout(8000));
 const identity=await db.auth.getUser().catch(()=>null);
 const user=identity?.data.user;
 if(!identity||identity.error||!user||user.id!==ownerId||user.is_anonymous!==true)return null;
 return <AnonymousMealSave/>;
}
