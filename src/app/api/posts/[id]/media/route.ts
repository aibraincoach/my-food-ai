import {removeLeftoversPhoto} from '@/lib/posts/remove-leftovers-photo';
import {DualMediaWriteFailure} from '@/lib/media/store/dual-write';
import {abortSignals} from '@/lib/cancellation';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import { capUser } from "@/lib/limits/user-cap";
import {after,NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
import {attachPostPhoto,AttachmentStageExpired,ATTACH_REFUSALS} from '@/lib/posts/attach-photo';
export const maxDuration = 300;

export async function POST(request:Request,context:{params:Promise<{id:string}>}){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});
 const capped = await capUser(user.id,"correct",undefined,{anonymous:user.is_anonymous===true}); if (capped) return capped;
 const {id}=await context.params;if(!isUuid(id))return NextResponse.json({message_code: "route_9c5ac1fe3dd7"},{status:404});
 const {data:post,error:readError}=await client.from('posts').select('id').eq('id',id).maybeSingle();
 if(readError)return NextResponse.json({message_code: "route_b91d61a2bc90"},{status:503});
 // #970: a meal deleted while its photo was on the way says so, with the same sentence the attach refusal uses.
 if(!post){const missing=ATTACH_REFUSALS.get('Post not found')!;return NextResponse.json({ message_code: missing.message_code,code:missing.code},{status:404});}
 const body=await request.json().catch(()=>null),photo=body?.photo;
 if(typeof body?.not_eaten!=='boolean'||!photo||typeof photo.path!=='string'||!new RegExp(`^${user.id}/[0-9a-f-]{36}/0[.]jpg$`).test(photo.path)||!Number.isSafeInteger(photo.width)||!Number.isSafeInteger(photo.height)||photo.width<1||photo.width>4096||photo.height<1||photo.height>4096)return NextResponse.json({message_code: "route_feddb7c47125"},{status:400});
 try{
  const result=await attachPostPhoto(createAdminClient(),id,user.id,photo,body.not_eaten);
  after(async()=>{try{await fetch(new URL('/api/jobs/tick',request.url),{cache:'no-store',signal:abortSignals.timeout(10000)});}catch{/* Durable queue is retried by the wake. */}});
  return NextResponse.json({media_id:result.mediaId,post_id:id},{status:201});
 }catch(error){
  if(error instanceof AttachmentStageExpired)return NextResponse.json({ message_code: error.failure.code,code:error.code},{status:409});
  const code=(error as {code?:string;cause?:{code?:string}})?.cause?.code??(error as {code?:string})?.code;
  const refusal=(error as {refusal?:string})?.refusal;
  // The client decides retry from the body code (PERMANENT_ATTACH_REFUSALS), not the status: a 22023 refusal is 400 and a 23514 is 422.
  return NextResponse.json({ message_code: error instanceof CaptureFailureError ? error.failure.code : error instanceof Error ? "unknownFailure" : "route_f9138625bc22",...(refusal?{code:refusal}:{})},{status:error instanceof DualMediaWriteFailure&&error.kind==='exists'?409:code==='42501'?404:code==='55000'||code==='PT409'?409:code?.startsWith('22')?400:code==='23514'?422:503});
 }
}

export async function DELETE(request:Request,{params}:{params:Promise<{id:string}>}){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});
 const capped=await capUser(user.id,'correct',undefined,{anonymous:user.is_anonymous===true});if(capped)return capped;
 const {id}=await params;const mediaId=new URL(request.url).searchParams.get('media_id');
 if(!isUuid(id)||!isUuid(mediaId))return Response.json({message_code:"unknownFailure"},{status:404});
 const {data:photo,error:readError}=await client.from('post_media').select('id,not_eaten').eq('id',mediaId).eq('post_id',id).maybeSingle();
 if(readError)return NextResponse.json({message_code: "route_ddbbbee9f719"},{status:503});
 if(!photo)return Response.json({message_code:"unknownFailure"},{status:404});
 if(photo.not_eaten){
  try{
   const removed=await removeLeftoversPhoto(createAdminClient(),id,user.id,mediaId);
   if(!removed)return Response.json({message_code:'unknownFailure'},{status:404});
   after(async()=>{try{await fetch(new URL('/api/jobs/tick',request.url),{cache:'no-store',signal:abortSignals.timeout(10000)});}catch{/* Cleanup/card-only jobs are durable; nutrition already committed. */}});
   return new Response(null,{status:204});
  }catch(error){
   const cause=(error as {code?:string;cause?:{code?:string}}).cause?.code??(error as {code?:string}).code;
   const waiting=cause==='PT409'&&(error as {cause?:{message?:string}}).cause?.message==='Meal work is still running';
   return NextResponse.json({message_code:'route_0c82f1c92275',...(waiting?{code:'leftovers_removal_busy'}:{})},{status:cause==='PT409'?409:503});
  }
 }
 const {data,error}=await client.rpc('remove_post_media',{p_media_id:mediaId});
 if(error)return NextResponse.json({message_code:error.code==='PT409'?'lastFoodPhotoRemovalRefused':'route_0c82f1c92275'},{status:error.code==='PT409'?409:503});
 if(!data)return Response.json({message_code:"unknownFailure"},{status:404});
 after(async()=>{try{await fetch(new URL('/api/jobs/tick',request.url),{cache:'no-store',signal:abortSignals.timeout(10000)});}catch{/* Durable wake retries. */}});
 return new Response(null,{status:204});
}

export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});
 const capped=await capUser(user.id,'correct',undefined,{anonymous:user.is_anonymous===true});if(capped)return capped;
 const {id}=await params;const mediaId=new URL(request.url).searchParams.get('media_id');
 if(!isUuid(id)||!isUuid(mediaId))return Response.json({message_code:"unknownFailure"},{status:404});
 const body=await request.json().catch(()=>null);
 if(body?.not_eaten!==false)return NextResponse.json({message_code: "route_fff732b010cc"},{status:400});
 const {data:photo,error:readError}=await client.from('post_media').select('id').eq('id',mediaId).eq('post_id',id).maybeSingle();
 if(readError)return NextResponse.json({message_code: "route_ddbbbee9f719"},{status:503});
 if(!photo)return Response.json({message_code:"unknownFailure"},{status:404});
 const {data:jobId,error}=await client.rpc('unmark_not_eaten',{p_media_id:mediaId});
 if(error)return NextResponse.json({ message_code: error.code==='55000' ? "route_e3e80626edf3" : "route_1841fc578710"},{status:error.code==='42501'?404:error.code==='55000'?409:503});
 after(async()=>{try{await fetch(new URL('/api/jobs/tick',request.url),{cache:'no-store',signal:abortSignals.timeout(10000)});}catch{/* Durable wake retries. */}});
 return NextResponse.json({job_id:jobId});
}
