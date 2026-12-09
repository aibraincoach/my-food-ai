import {abortSignals} from '@/lib/cancellation';
import {createAdminClient} from '@/lib/supabase/admin';
import {parseCollectionCursor,type CollectionCursor} from '@/lib/posts/collection-cursor';
import {CaptureFailureError} from '@/lib/posts/capture-failure';
import {NextResponse} from 'next/server';
import {createClient} from '@/lib/supabase/server';
import {isUuid} from '@/lib/posts/items';
import {listSaved,savedForSource,savePost} from '@/lib/posts/saved';
export async function GET(request:Request){
 const params=new URL(request.url).searchParams,source=params.get('source_post_id'),search=params.get('q')??'';let cursor:CollectionCursor|undefined;
 try{if(params.has('cursor'))cursor=parseCollectionCursor(params.get('cursor')!);if(search.length>80||source!==null&&!isUuid(source))throw Error();}catch{return NextResponse.json({message_code:'error_0795a0b4a0a6'},{status:400});}
 const db=await createClient(abortSignals.timeout(8000));const{data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({message_code:'route_ac6a88b19530'},{status:401});
 try{return NextResponse.json(source?{savedMealId:await savedForSource(db,user.id,source)}:await listSaved(db,user.id,cursor,search));}catch{return NextResponse.json({message_code:'route_f113aa0fb999'},{status:503});}
}
export async function POST(request:Request){const db=await createClient();const{data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({message_code: "route_ac6a88b19530"},{status:401});const body=await request.json().catch(()=>null);if(!isUuid(body?.post_id))return NextResponse.json({message_code: "route_68f7b121048f"},{status:400});try{return NextResponse.json(await savePost(createAdminClient(),body.post_id,user.id));}catch(e){const code=(e as {code?:string})?.code;return NextResponse.json({message_code: e instanceof CaptureFailureError ? e.failure.code : "error_0795a0b4a0a6"},{status:e instanceof CaptureFailureError&&e.failure.code==='route_6798c08ac231'?404:code==='42501'?409:400});}}
