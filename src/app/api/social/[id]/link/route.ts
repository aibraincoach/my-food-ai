import {abortSignals} from '@/lib/cancellation';
import {authRedirectOrigin} from '@/lib/auth/redirect-origin';
import {createClient} from '@/lib/supabase/server';
import {createAdminClient} from '@/lib/supabase/admin';
import {isUuid} from '@/lib/posts/items';
import {newShareSecret,shareSecretHash,LINK_HEADERS} from '@/lib/sharing/capability';
import {encryptShareSecret,decryptShareSecret} from '@/lib/sharing/link-crypto';
export const maxDuration=20;
const fail=(status:number)=>new Response(null,{status,headers:LINK_HEADERS});
async function context(request:Request,params:Promise<{id:string}>){
 // Reuse the app's exact trusted-origin list. Framework/proxy URL hosts may
 // differ from the browser's public host; never trust forwarded host headers.
 const origin=request.headers.get('origin');
 if((request.method!=='GET'&&!origin)||(origin&&!authRedirectOrigin(origin))||request.headers.get('sec-fetch-site')==='cross-site')return null;
 const {id}=await params;if(!isUuid(id))return null;
 const db=await createClient(abortSignals.timeout(8000)),{data:{user},error}=await db.auth.getUser();if(error||!user)return null;
 // Check the verified session and ownership through RLS before constructing a
 // service client, reading ciphertext or decrypting anything.
 const post=await db.from('posts').select('id,user_id').eq('id',id).eq('user_id',user.id).is('deleted_at',null).maybeSingle();
 if(post.error)throw new Error('Ownership check unavailable');
 return post.data?.user_id===user.id?{id,userId:user.id,admin:createAdminClient(abortSignals.timeout(8000))}:null;
}
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{const c=await context(request,params);if(!c)return fail(404);
 const {data,error}=await c.admin.rpc('owner_meal_link_cipher',{p_post_id:c.id,p_user_id:c.userId});if(error)return fail(503);
 if(!data)return Response.json({enabled:false,secret:null},{headers:LINK_HEADERS});
 if(typeof data.enabled!=='boolean'||typeof data.show_name!=='boolean')return fail(503);
 if(!data.enabled)return Response.json({enabled:false,secret:null,showName:data.show_name},{headers:LINK_HEADERS});
 const secret=await decryptShareSecret(c.id,data.ciphertext,data.key_version);
 if(await shareSecretHash(secret)!==data.sha256)return fail(503);
 // The cipher, version and hash are never serialized. Only this owner route
 // can return the plaintext link for the panel to copy again.
 return Response.json({enabled:true,secret,showName:data.show_name},{headers:LINK_HEADERS});
 }catch{return fail(503);}
}
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 try{const c=await context(request,params);if(!c)return fail(404);const input=await request.json().catch(()=>null);if(typeof input?.showName!=='boolean')return fail(400);
 const secret=newShareSecret(),encrypted=await encryptShareSecret(c.id,secret);
 const {data,error}=await c.admin.rpc('replace_meal_share_link',{p_post_id:c.id,p_user_id:c.userId,p_sha256:await shareSecretHash(secret),p_ciphertext:encrypted.ciphertext,p_key_version:encrypted.keyVersion,p_show_name:input.showName});if(error)return fail(503);if(data!==true)return fail(404);
 return Response.json({enabled:true,secret,showName:input.showName},{headers:LINK_HEADERS});
 }catch{return fail(503);}
}
export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
 try{const c=await context(request,params);if(!c)return fail(404);const input=await request.json().catch(()=>null);if(typeof input?.enabled!=='boolean'||typeof input?.showName!=='boolean')return fail(400);
 const {data,error}=await c.admin.rpc('configure_meal_share_link',{p_post_id:c.id,p_user_id:c.userId,p_enabled:input.enabled,p_show_name:input.showName});if(error)return fail(503);if(data!==true)return fail(404);
 return Response.json({enabled:input.enabled,showName:input.showName},{headers:LINK_HEADERS});
 }catch{return fail(503);}
}
