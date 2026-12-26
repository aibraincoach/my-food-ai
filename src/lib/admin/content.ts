import 'server-only';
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
import {adminUuid,record,list,projectAdminPost,projectAdminComment,projectAdminAudit} from './content-projection';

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
export type AdminReportListRow={id:string;post_id:string;user_id:string;handle:string|null;kind:string;reason:string;reasons:string[]|null;note:string;target_item_id:unknown;created_at:string;mail_state:unknown;mail_attempts:unknown;completed_at:unknown;opened_at:string|null;analysis_duration_ms:number|null;meal_kind:string|null;meal_caption:string;meal_deleted:boolean};
export type AdminListedReport={id:string|null;post_id:string;user_id:string;handle:string|null;reason:string;reasons:string[];note:string;created_at:string;analysis_duration_ms:number|null;meal_kind:string|null;meal_caption:string;meal_deleted:boolean;photo_id:string|null};
export type AdminReportList={rows:AdminListedReport[];more:boolean};
/** The Reports page's two lists, newest first. */
export async function readAdminReportLists(down:number,numbers:number,signal:AbortSignal):Promise<{down:AdminReportList;numbers:AdminReportList}>{
 const{user}=await requireOwner(signal),{data,error}=await createAdminClient(signal).rpc('admin_report_lists',{p_actor:user.id,p_down:down,p_numbers:numbers});
 if(error||!data)throw Error('Reports could not be read.');
 const text=(value:unknown)=>typeof value==='string'?value:'',maybe=(value:unknown)=>typeof value==='string'&&value?value:null;
 const read=(value:unknown,limit:number):AdminReportList=>{const all=list(value,limit+1);return{more:all.length>limit,rows:all.slice(0,limit).map(entry=>{const r=record(entry);
  return{id:maybe(r.id),post_id:text(r.post_id),user_id:text(r.user_id),handle:maybe(r.handle),reason:text(r.reason),reasons:Array.isArray(r.reasons)?r.reasons.filter((reason):reason is string=>typeof reason==='string'):[],note:text(r.note),created_at:text(r.created_at),analysis_duration_ms:typeof r.analysis_duration_ms==='number'?r.analysis_duration_ms:null,meal_kind:maybe(r.meal_kind),meal_caption:text(r.meal_caption),meal_deleted:r.meal_deleted===true,photo_id:maybe(r.photo_id)};})};};
 const lists=record(data);return{down:read(lists.down,down),numbers:read(lists.numbers,numbers)};
}
export type AdminReportGroupRow={days:unknown;dimension:unknown;key:unknown;count:unknown;source_kind:unknown;identity_state:unknown};
export type AdminFeedbackTotalRow={days:number;key:string;count:number};
export async function readAdminFeedbackTotals(signal:AbortSignal):Promise<AdminFeedbackTotalRow[]>{const{user}=await requireOwner(signal);const{data,error}=await createAdminClient(signal).rpc('admin_feedback_totals',{p_actor:user.id});if(error)throw new Error('Totals could not be read.');if(!Array.isArray(data))throw new Error('Totals could not be read.');return data.map((value)=>{const row=record(value);const days=Number(row.days),count=Number(row.count),key=typeof row.key==='string'?row.key:'';if(!Number.isInteger(days)||days<=0||!Number.isInteger(count)||count<0||!key)throw new Error('Totals could not be read.');return{days,key,count};});}
export async function readAdminReports(post:string|null,before:string|null,groups:true,signal:AbortSignal):Promise<{groups:AdminReportGroupRow[]}>;
export async function readAdminReports(post:string|null,before:string|null,groups:false,signal:AbortSignal):Promise<{reports:AdminReportListRow[];nextCursor:string|null}>;
export async function readAdminReports(post:string|null,before:string|null,groups:boolean,signal:AbortSignal){const{user}=await requireOwner(signal);if(post!==null&&!adminUuid(post))notFound();const cursor=before?parseFeedCursor(before):null,db=createAdminClient(signal);if(groups){const{data,error}=await db.rpc('admin_report_groups',{p_actor:user.id,p_post_id:post});if(error)throw Error('Reports could not be read.');if(!Array.isArray(data))throw Error('Reports could not be read.');return{groups:data.map(value=>{const row=record(value);return{days:row.days,dimension:row.dimension,key:row.key,count:row.count,source_kind:row.source_kind,identity_state:row.identity_state};})};}const{data,error}=await db.rpc('admin_read_reports',{p_actor:user.id,p_post_id:post,p_before:cursor?.eaten_at??null,p_before_id:cursor?.id??null,p_limit:25});if(error)throw Error('Reports could not be read.');if(!Array.isArray(data))throw Error('Reports could not be read.');const rows=list(data,26),reports=rows.slice(0,25).map(value=>{const r=record(value);const str=(field:unknown)=>typeof field==='string'?field:'';const reasons=Array.isArray(r.reasons)?r.reasons.filter((entry):entry is string=>typeof entry==='string'):null;const duration=typeof r.analysis_duration_ms==='number'&&Number.isFinite(r.analysis_duration_ms)?r.analysis_duration_ms:null;return{id:str(r.id),post_id:str(r.post_id),user_id:str(r.user_id),handle:typeof r.handle==='string'?r.handle:null,kind:str(r.kind),reason:str(r.reason),reasons,note:str(r.note),target_item_id:r.target_item_id,created_at:str(r.created_at),mail_state:r.mail_state,mail_attempts:r.mail_attempts,completed_at:r.completed_at,opened_at:typeof r.opened_at==='string'?r.opened_at:null,analysis_duration_ms:duration,meal_kind:typeof r.meal_kind==='string'?r.meal_kind:null,meal_caption:typeof r.meal_caption==='string'?r.meal_caption:'',meal_deleted:r.meal_deleted===true};}),last=reports.at(-1);if(last&&(!adminUuid(last.id)||typeof last.created_at!=='string'))notFound();return{reports,nextCursor:rows.length>25&&last?encodeFeedCursor({eaten_at:last.created_at as string,id:last.id as string}):null};}
