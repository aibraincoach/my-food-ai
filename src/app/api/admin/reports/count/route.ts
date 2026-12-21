import {adminApi} from '@/lib/admin/api';
import {readUnopenedReportCount} from '@/lib/admin/console';
export async function GET(request:Request){return adminApi(request,async signal=>({count:await readUnopenedReportCount(signal)}));}
