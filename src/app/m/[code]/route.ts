import {mealStatisticsViewer,recordServedMeals} from '@/lib/social/meal-statistics';
import {connection} from 'next/server';
import {abortSignals} from '@/lib/cancellation';
import {createClient} from '@/lib/supabase/server';
const headers={'Cache-Control':'private, no-store','Content-Type':'text/plain; charset=utf-8','X-Robots-Tag':'noindex, nofollow'};
const missing=()=>new Response('Not found',{status:404,headers});
export async function GET(request:Request,{params}:{params:Promise<{code:string}>}){
 await connection();
 if(new URL(request.url).searchParams.has('s')){const{attributionLanding}=await import('@/lib/sharing/attribution-landing');const{NextRequest}=await import('next/server');const landing=await attributionLanding(new NextRequest(request.url,{method:request.method,headers:request.headers,signal:request.signal}));if(landing)return landing;}
 const {code}=await params;if(!/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(code))return missing();
 try{
  const db=await createClient(abortSignals.timeout(8000)),viewer=mealStatisticsViewer(db),{data,error}=await db.rpc('resolve_meal_share',{p_code:code});
  if(error)throw error;if(!data)return missing();
  if(typeof data!=='string'||!/^[a-f0-9-]{36}$/.test(data))throw new Error('Invalid meal address');
  if(request.method==='GET')recordServedMeals([data],await viewer,'link-open');
  return new Response(null,{status:307,headers:{'Cache-Control':'private, no-store',Location:'/social/'+data,'X-Robots-Tag':'noindex, nofollow'}});
 }catch{return new Response('The meal could not be loaded. Try again.',{status:503,headers});}
}
