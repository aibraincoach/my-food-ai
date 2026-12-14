import {adminApi} from '@/lib/admin/api';
import {requireConsoleOwner} from '@/lib/admin/owner';
import {createAdminClient} from '@/lib/supabase/admin';
import {adminUuid} from '@/lib/admin/content-projection';
import {readPhotoDecision} from '@/lib/admin/photo-decision-body';

export async function POST(request:Request,{params}:{params:Promise<{id:string;media:string}>}){
 return adminApi(request,async signal=>{
  const {user}=await requireConsoleOwner(signal);
  const {id,media}=await params;if(!adminUuid(id)||!adminUuid(media))throw Error('Unavailable');
  const decision=await readPhotoDecision(request,signal);
  const {data,error}=await createAdminClient(signal).rpc('decide_photo_screen',{
   p_actor:user.id,p_post:id,p_media:media,p_inspection:decision.inspectionId,p_action:decision.action,
  });
  if(error||data!==true)throw Error('Decision is unavailable or changed');
  return{ok:true,action:decision.action};
 });
}
