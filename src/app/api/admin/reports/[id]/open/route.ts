import {adminApi} from '@/lib/admin/api';
import {markReportOpened} from '@/lib/admin/console';
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){const {id}=await params;return adminApi(request,async signal=>({opened:await markReportOpened(id,signal)}));}
