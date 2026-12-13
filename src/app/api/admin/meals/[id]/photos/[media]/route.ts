import {abortSignals} from '@/lib/cancellation';
import {ADMIN_HEADERS,adminDenied} from '@/lib/admin/api';
import {readAdminPhoto} from '@/lib/admin/content';
export async function GET(request:Request,{params}:{params:Promise<{id:string;media:string}>}){const scope=abortSignals.scope([request.signal],8000);try{const{id,media}=await params,photo=await readAdminPhoto(id,media,scope.signal);scope.signal.throwIfAborted();return new Response(photo.bytes,{headers:{...ADMIN_HEADERS,'Content-Type':photo.type,...(photo.inspection?{'X-MFA-Photo-Inspection':photo.inspection.id,'X-MFA-Photo-Generation':photo.inspection.generation,'X-MFA-Photo-SHA256':photo.inspection.sha256}:{})}});}catch{return adminDenied();}finally{scope.abort();scope.dispose();}}
