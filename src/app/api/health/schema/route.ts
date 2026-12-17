import {NextResponse} from 'next/server';
import {probeSchema} from '@/lib/health/schema-probe';

export async function GET() {
  const {ok,traces}=await probeSchema();
  return NextResponse.json({ok,traces},{status:ok&&traces==='ok'?200:503,headers:{'Cache-Control':'no-store'}});
}
