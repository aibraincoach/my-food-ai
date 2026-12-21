import {abortSignals} from '@/lib/cancellation';
import {ADMIN_HEADERS,adminDenied} from '@/lib/admin/api';
import {readAdminPhotoThumb} from '@/lib/admin/content';
export async function GET(request:Request,{params}:{params:Promise<{id:string;media:string}>}){const scope=abortSignals.scope([request.signal],8000);try{const{id,media}=await params,bytes=await readAdminPhotoThumb(id,media,scope.signal);scope.signal.throwIfAborted();return new Response(bytes,{headers:{...ADMIN_HEADERS,'Content-Type':'image/webp'}});}catch{return adminDenied();}finally{scope.abort();scope.dispose();}}