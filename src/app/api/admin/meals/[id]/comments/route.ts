import {adminApi} from '@/lib/admin/api';
import {readAdminContent} from '@/lib/admin/content';
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){return adminApi(request,async signal=>readAdminContent('comments',(await params).id,new URL(request.url).searchParams.get('before'),signal));}
