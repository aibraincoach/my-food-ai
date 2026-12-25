import {SEARCH_SERVER_TIMEOUT_MS} from '@/lib/search/deadline';
import {abortSignals} from '@/lib/cancellation';
import {NextResponse} from "next/server";
import {createClient} from "@/lib/supabase/server";
import {searchPosts,SearchRefused} from "@/lib/search/query";
import {capUser} from "@/lib/limits/user-cap";
export async function GET(request:Request) {
  const scope=abortSignals.scope([request.signal],SEARCH_SERVER_TIMEOUT_MS);
  try{
  const db=await createClient(scope.signal);const {data:{user}}=await db.auth.getUser();
  if(!user) return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});
  const params=new URL(request.url).searchParams;
  const query=params.get("q")?.trim();
  const cookieZone=request.headers.get("cookie")?.split(";").map(value=>value.trim()).find(value=>value.startsWith("time-zone="))?.slice("time-zone=".length);
  const zone=params.get("tz")??cookieZone;
  if(!query||query.length>500) return NextResponse.json({message_code: "route_479b6763158f"},{status:400});
  return NextResponse.json(await searchPosts(db,query,zone,user.id,scope.signal,()=>capUser(user.id,"search",undefined,{anonymous:user.is_anonymous===true})),{headers:{"Cache-Control":"private, no-store"}});
  }
  catch(error){if(error instanceof SearchRefused)return error.response;return NextResponse.json({message_code: "route_5009b2086617"},{status:503});}
  finally{scope.dispose();}
}
