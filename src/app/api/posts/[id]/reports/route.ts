import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {readReportBody} from '@/lib/reports/body';
import {parseMealReport} from '@/lib/reports/contract';
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({code:'unauthorized'},{status:401});
 const {id}=await params;if(!isUuid(id))return new Response(null,{status:404});
 const {data:post,error}=await client.from('posts').select('id').eq('id',id).eq('user_id',user.id).eq('status','ready').is('deleted_at',null).maybeSingle();
 if(error)return new Response(null,{status:500});if(!post)return new Response(null,{status:404});
 const [{data:revision,error:revisionError},{data:items,error:itemsError}]=await Promise.all([
  client.rpc('feedback_revision',{p_post_id:id}),client.from('current_post_items').select('id,name').eq('post_id',id).order('id')]);
 if(revisionError||itemsError)return new Response(null,{status:500});
 return NextResponse.json({revision,items:items??[]},{headers:{'Cache-Control':'private, no-store'}});
}
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 const client=await createClient();const {data:{user}}=await client.auth.getUser();
 if(!user)return NextResponse.json({code:'unauthorized'},{status:401});
 const {id}=await params;if(!isUuid(id))return new Response(null,{status:404});
 // A small bounded body, no arbitrary snapshot, reporter identity or recipient.
 let body:unknown;try{body=await readReportBody(request);}catch(error){return new Response(null,{status:error instanceof RangeError?413:400});}
 const report=parseMealReport(body);if(!report)return new Response(null,{status:400});
 const {data,error}=await client.rpc('record_meal_report',{p_post_id:id,p_request_id:report.requestId,p_model_comment_id:report.modelCommentId,p_fingerprint:report.fingerprint,p_kind:report.kind,p_target_item_id:report.targetItemId,p_reason:report.reason,p_note:report.note,p_reasons:report.kind==='down'&&report.targetItemId===null?(report.reasons??[report.reason]):null});
 if(error)return NextResponse.json({code:error.code==='PT409'?'stale':'save_failed'},{status:error.code==='PT409'?409:error.code==='42501'?404:error.code==='22023'?400:500});
 return NextResponse.json({id:data},{status:201,headers:{'Cache-Control':'private, no-store'}});
}
