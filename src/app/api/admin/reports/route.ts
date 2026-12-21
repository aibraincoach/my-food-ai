import {adminApi} from '@/lib/admin/api';
import {readAdminReports} from '@/lib/admin/content';
export async function GET(request:Request){const q=new URL(request.url).searchParams;const post=q.get('post'),before=q.get('before');return adminApi(request,signal=>q.get('groups')==='true'?readAdminReports(post,before,true,signal):readAdminReports(post,before,false,signal));}
