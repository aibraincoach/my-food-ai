import {adminApi} from '@/lib/admin/api';
import {readAdminAudit} from '@/lib/admin/content';
export async function GET(request:Request){const query=new URL(request.url).searchParams;return adminApi(request,signal=>readAdminAudit(query.get('before'),query.get('beforeId'),signal));}
