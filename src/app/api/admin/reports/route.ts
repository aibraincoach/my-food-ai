import {adminApi} from '@/lib/admin/api';
import {readAdminReports} from '@/lib/admin/content';
export async function GET(request:Request){const q=new URL(request.url).searchParams;return adminApi(request,signal=>readAdminReports(q.get('post'),q.get('before'),q.get('groups')==='true',signal));}
