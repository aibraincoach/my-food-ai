import 'server-only';
import {after} from 'next/server';
import {validAdminOpenNonce} from './page-audit';
import {notFound} from 'next/navigation';
import {getLocale} from 'next-intl/server';
import {projectConsolePerson} from './console';
import {requireOwner,requireConsoleOwner} from './owner';
import {createAdminClient} from '@/lib/supabase/admin';
import {parseFeedCursor,encodeFeedCursor,validTimestamp} from '@/lib/posts/feed-cursor';
import {formatCommentMessage} from '@/lib/posts/comment-message';
import {nutritionTranslator} from '@/i18n/nutrition';
import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import {withR2Reads} from '@/lib/media/store/read-server';
import {MAX_ORIGINAL_PHOTO_BYTES} from '@/lib/media/photo-limits';
import {inspectOriginalPhoto,readOrdinaryAdminPhoto} from './photo-inspection';
import {readPhotoScreen,photoScreenIdentity} from '@/lib/moderation/photo-screen-read';
import {SHARP_FEED_BOXES} from '@/lib/posts/feed-photo';
import {storedSharpPhoto} from '@/lib/posts/stored-photo';
import {isOwnedPhotoPath} from '@/lib/media/paths';
import {adminUuid,record,list,projectAdminPost,projectAdminComment,projectAdminAudit} from './content-projection';

const ADMIN_REPORT_THUMB_BOX = SHARP_FEED_BOXES['sharp-v2-320.webp'];

export async function readAdminContent(surface:'person'|'feed'|'meal'|'comments',target:string,before:string|null,signal:AbortSignal,pageNonce?:string){
 if(pageNonce!==undefined&&!validAdminOpenNonce(pageNonce))notFound();
 const {user}=await requireOwner(signal);if(!adminUuid(target))notFound();const cursor=before?parseFeedCursor(before):null,db=createAdminClient(signal);
 const{data,error}=await db.rpc('admin_read_content',{p_actor:user.id,p_surface:surface,p_target:surface==='person'||surface==='feed'?target:null,p_post:surface==='meal'||surface==='comments'?target:null,p_before:cursor?.eaten_at??null,p_before_id:cursor?.id??null,p_limit:12,p_request_nonce:pageNonce??null});
 if(error||!data)notFound();const raw=record(data);
 if(surface==='comments'){
  const locale=await getLocale(),t=nutritionTranslator(locale==='ja'?'ja':'en');const rows=list(raw.comments,13),page=rows.slice(0,12).map(c=>projectAdminComment(c,value=>formatCommentMessage(value,t,locale==='ja'?'ja':'en'))),last=page.at(-1);
  return{comments:page,nextCursor:rows.length>12&&last?encodeFeedCursor({eaten_at:last.created_at,id:last.id}):null};
 }
 const rows=list(raw.posts,13),posts=rows.slice(0,12).map(projectAdminPost),last=posts.at(-1);
 if(surface==='meal')return{posts,nextCursor:null};
 const person=record(raw.person);if(!adminUuid(person.id)||typeof person.handle!=='string'&&person.handle!==null||typeof person.display_name!=='string'&&person.display_name!==null)notFound();
 const email=surface==='person'?person.email:null;if(email!==null&&typeof email!=='string')notFound();
 return{facts:surface==='person'?projectConsolePerson(raw.facts):null,person:{id:person.id,handle:person.handle,display_name:person.display_name,...(surface==='person'?{email}:{})},posts,nextCursor:rows.length>12&&last?encodeFeedCursor({eaten_at:last.eaten_at,id:last.id}):null};
}
export async function changeAdminAccess(target:string,grant:boolean,signal:AbortSignal){const{user}=await requireConsoleOwner(signal);if(!adminUuid(target)||typeof grant!=='boolean')notFound();const{data,error}=await createAdminClient(signal).rpc('change_admin_access',{p_actor:user.id,p_target:target,p_grant:grant});if(error||!data)notFound();const role=record(data).role;if(role!=='admin'&&role!=='user')notFound();return{role};}
export async function readAdminAudit(before:string|null,beforeId:string|null,signal:AbortSignal){const{user}=await requireOwner(signal);if((before===null)!==(beforeId===null)||before!==null&&!validTimestamp(before)||beforeId!==null&&!/^[1-9][0-9]{0,18}$/.test(beforeId))notFound();const{data,error}=await createAdminClient(signal).rpc('admin_read_audit',{p_actor:user.id,p_before:before,p_before_id:beforeId,p_limit:50});if(error||!Array.isArray(data))notFound();const rows=list(data,51),entries=rows.slice(0,50).map(projectAdminAudit),last=entries.at(-1);return{entries,next:rows.length>50&&last?{before:last.viewed_at,beforeId:last.id}:null};}
export async function readAdminPhoto(post:string,media:string,signal:AbortSignal){const{user,role}=await requireOwner(signal);if(!adminUuid(post)||!adminUuid(media))notFound();const db=createAdminClient(signal),{data,error}=await db.rpc('admin_read_photo',{p_actor:user.id,p_post:post,p_media:media});if(error||!data)notFound();const path=record(data).storage_path;if(typeof path!=='string')notFound();
 // Authenticated private proxy, no reusable public/signed capability in HTML.
 const read=async()=>{const key=process.env.SUPABASE_SECRET_KEY,origin=process.env.NEXT_PUBLIC_SUPABASE_URL;if(!key||!origin)notFound();const store=await withR2Reads(serviceMediaStore(db,{origin,headers:{apikey:key,Authorization:'Bearer '+key}})),result=await store.get(path,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal});if(result.error)notFound();const type=result.data.headers.get('content-type')?.split(';')[0];if(!type||!['image/webp','image/jpeg','image/png'].includes(type)){await result.data.body?.cancel();notFound();}return{bytes:new Uint8Array(await result.data.arrayBuffer()),type};};
 return role==='owner'?inspectOriginalPhoto(db,user.id,post,media,path,read):readOrdinaryAdminPhoto(db,user.id,post,media,path,read);}
export async function readAdminPhotoThumb(post:string,media:string,signal:AbortSignal){
 const{user}=await requireOwner(signal);if(!adminUuid(post)||!adminUuid(media))notFound();const db=createAdminClient(signal),{data,error}=await db.rpc('admin_read_photo_thumb',{p_actor:user.id,p_post:post,p_media:media});if(error||!data)notFound();const path=record(data).storage_path;if(typeof path!=='string')notFound();
 const{data:row,error:rowError}=await db.from('post_media').select('storage_path,posts!inner(user_id)').eq('id',media).eq('post_id',post).eq('kind','photo').maybeSingle();const author=(row?.posts as unknown as {user_id?:unknown}|null)?.user_id;if(rowError||row?.storage_path!==path||typeof author!=='string'||!isOwnedPhotoPath(path,author,post))notFound();
 const screen=await readPhotoScreen(db,post,media,user.id);if(!screen)notFound();const key=process.env.SUPABASE_SECRET_KEY,origin=process.env.NEXT_PUBLIC_SUPABASE_URL;if(!key||!origin)notFound();
 const output=await storedSharpPhoto(db,path,ADMIN_REPORT_THUMB_BOX,{apikey:key,Authorization:'Bearer '+key},signal,{kind:'service'},photoScreenIdentity(screen),{defer:after,client:signal=>createAdminClient(signal)});return new Uint8Array(output);}
export async function readAdminReports(post:string|null,before:string|null,groups:boolean,signal:AbortSignal){const{user}=await requireOwner(signal);if(post!==null&&!adminUuid(post))notFound();const cursor=before?parseFeedCursor(before):null,db=createAdminClient(signal);if(groups){const{data,error}=await db.rpc('admin_report_groups',{p_actor:user.id,p_post_id:post});if(error)throw Error('Reports could not be read.');if(!Array.isArray(data))throw Error('Reports could not be read.');return{groups:data.map(value=>{const row=record(value);return{days:row.days,dimension:row.dimension,key:row.key,count:row.count,source_kind:row.source_kind,identity_state:row.identity_state};})};}const{data,error}=await db.rpc('admin_read_reports',{p_actor:user.id,p_post_id:post,p_before:cursor?.eaten_at??null,p_before_id:cursor?.id??null,p_limit:25});if(error)throw Error('Reports could not be read.');if(!Array.isArray(data))throw Error('Reports could not be read.');const rows=list(data,26),reports=rows.slice(0,25).map(value=>{const r=record(value);return{id:r.id,post_id:r.post_id,user_id:r.user_id,handle:typeof r.handle==='string'?r.handle:null,kind:r.kind,reason:r.reason,note:r.note,target_item_id:r.target_item_id,created_at:r.created_at,mail_state:r.mail_state,mail_attempts:r.mail_attempts,completed_at:r.completed_at,opened_at:typeof r.opened_at==='string'?r.opened_at:null,meal_caption:typeof r.meal_caption==='string'?r.meal_caption:'',meal_deleted:r.meal_deleted===true,meal_owner_id:adminUuid(r.meal_owner_id)?r.meal_owner_id:null,meal_photo_id:adminUuid(r.meal_photo_id)?r.meal_photo_id:null};}),last=reports.at(-1);if(last&&(!adminUuid(last.id)||typeof last.created_at!=='string'))notFound();return{reports,nextCursor:rows.length>25&&last?encodeFeedCursor({eaten_at:last.created_at as string,id:last.id as string}):null};}
