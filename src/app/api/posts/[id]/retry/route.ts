import {abortSignals} from '@/lib/cancellation';
import { capUser } from "@/lib/limits/user-cap";
import { after, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { retryKind } from "@/lib/posts/retry-kind";
import { enqueueRetry } from "@/lib/posts/retry";
export async function POST(request: Request, {params}:{params:Promise<{id:string}>}) {
  const db=await createClient();
  const {data:{user}}=await db.auth.getUser();
  if(!user) return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});
 const capped = await capUser(user.id,"correct",undefined,{anonymous:user.is_anonymous===true}); if (capped) return capped;
  const {id}=await params;
  const owned = await db.from("posts").select("id,status,analysis_initialized_at").eq("id",id).eq("user_id",user.id).maybeSingle();
  if(owned.error)return NextResponse.json({message_code: "route_eeb4241e111b"},{status:500});
  if(!owned.data||owned.data.status!=="failed")return NextResponse.json({message_code: "route_f30eb3fa7754"},{status:409});
  const admin=createAdminClient();
  const failed=await admin.from("jobs").select("kind,payload").eq("post_id",id).eq("status","error")
    .order("finished_at",{ascending:false,nullsFirst:false}).order("created_at",{ascending:false}).order("id",{ascending:false}).limit(1).maybeSingle();
  if(failed.error)return NextResponse.json({message_code: "route_3ee610789016"},{status:500});
  const kind=retryKind(failed.data?.kind, owned.data.analysis_initialized_at != null);
  if(!kind)return NextResponse.json({message_code: "route_a2b910271c63"},{status:409});
  // Re-running analyze after an edit would discard the user's corrected items.
  // A fresh correction job reads its durable applied-message cursor itself.
  const previous=failed.data?.payload;
  const retryPayload=kind==='recompute'&&(previous?.reason==='media_removed'||previous?.reason==='correction_reverted')?{
    reason:previous.reason,...(typeof previous.comment_id==='string'?{comment_id:previous.comment_id}:{}),
    ...(typeof previous.media_position==='number'?{media_position:previous.media_position}:{}),
    ...(previous.removal_rebuilt===true?{removal_rebuilt:true}:{}),
    ...(previous.reason==='media_removed'?{
      ...(previous.food_photo_removed===true?{food_photo_removed:true}:{}),
      ...(previous.media_unmarked===true?{media_unmarked:true}:{}),
      ...(typeof previous.removed_media_id==='string'?{removed_media_id:previous.removed_media_id}:{}),
    }:{}),
  }:kind==='recompute'&&previous?.reason==='drink_sync'&&previous?.saved_copy_repair===true?{
    reason:'drink_sync',saved_copy_repair:true,owner_id:user.id,saved_copy_sheets:Array.isArray(previous.saved_copy_sheets)?previous.saved_copy_sheets:[],
  }:undefined;
  const result=await enqueueRetry(admin,{postId:id,userId:user.id,kind,payload:retryPayload});
  if(result==="conflict") return NextResponse.json({message_code: "route_f30eb3fa7754"},{status:409});
  if(result==="error") return NextResponse.json({message_code: "route_4281763f5e8f"},{status:500});
  after(async()=>{await fetch(new URL("/api/jobs/tick",request.url),{cache:"no-store",signal:abortSignals.timeout(10000)});});
  return new Response(null,{status:204});
}
