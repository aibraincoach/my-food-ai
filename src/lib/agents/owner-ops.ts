import type {SupabaseClient} from '@supabase/supabase-js';
import {createAdminClient} from '@/lib/supabase/admin';
import {validTimestamp} from '@/lib/posts/feed-cursor';
import {serviceMediaStore} from '@/lib/media/store/supabase-server';
import {withR2Reads} from '@/lib/media/store/read-server';
import {mediaReadFailureStatus} from '@/lib/media/store/types';
import {MAX_ORIGINAL_PHOTO_BYTES} from '@/lib/media/photo-limits';
import {inspectOriginalPhoto} from '@/lib/admin/photo-inspection';
import {AgentError,type AgentIdentity} from './tokens';
import {resolveReadTable,tableListing} from './owner-tables';
import {OWNER_LIMITS} from './owner-tools';
import type {ApiMessageCode} from '@/i18n/api-codes';
export type OwnerArgs=Record<string,unknown>;
/** Structured result of one owner tool call; the MCP layer turns it into the agent reply. */
export type OwnerToolResult=
 | {ok:true;kind:'data';value:unknown}
 | {ok:true;kind:'photo';bytes:Uint8Array;type:string}
 | {ok:false;code:ApiMessageCode;status:number};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const invalid=()=>new AgentError('ownerMcpInvalidArgs',400);
function uuid(value:unknown):string{if(typeof value!=='string'||!UUID.test(value))throw invalid();return value;}
function integer(value:unknown,min:number,max:number,fallback:number):number{
 if(value===undefined)return fallback;
 if(typeof value!=='number'||!Number.isInteger(value)||value<min||value>max)throw invalid();
 return value;
}
function optionalText(value:unknown,max:number):string|null{
 if(value===undefined||value===null)return null;
 if(typeof value!=='string'||value.length>max||value.includes('\0'))throw invalid();
 return value;
}
function instant(value:unknown,dateOnly=false):string{
 if(typeof value!=='string')throw invalid();
 if(!(validTimestamp(value)||(dateOnly&&/^\d{4}-\d{2}-\d{2}$/.test(value)))||!Number.isFinite(Date.parse(value)))throw invalid();
 return value;
}
function pair(before:unknown,beforeId:unknown,idCheck:(v:unknown)=>string):{before:string|null;beforeId:string|null}{
 const b=before===undefined||before===null?null:instant(before);
 const id=beforeId===undefined||beforeId===null?null:idCheck(beforeId);
 if((b===null)!==(id===null))throw invalid();
 return {before:b,beforeId:id};
}
async function rpc<T>(db:SupabaseClient,name:string,args:Record<string,unknown>):Promise<T>{
 const {data,error}=await db.rpc(name,args);
 if(error){
  if(error.code==='42501')throw new AgentError('ownerMcpNotFound',404);
  if(error.code==='22023'||error.code==='22P02'||error.code==='22007'||error.code==='22003')throw new AgentError('ownerMcpInvalidArgs',400);
  if(error.code==='PT401')throw new AgentError('route_9ebe5656058e',401);
  if(error.code==='PT429')throw new AgentError('route_802600d12446',429);
  throw new AgentError('route_3e6b7ba7b910',503);
 }
 if(data===undefined||data===null)throw new AgentError('route_3e6b7ba7b910',503);
 return data as T;
}
async function auditOnly(db:SupabaseClient,args:Record<string,unknown>){
 const {error}=await db.rpc('owner_mcp_audit',args);
 if(error){
  if(error.code==='42501')throw new AgentError('route_9ebe5656058e',401);
  if(error.code==='22023')throw new AgentError('ownerMcpInvalidArgs',400);
  throw new AgentError('route_3e6b7ba7b910',503);
 }
}
function textResult(value:unknown):OwnerToolResult{return {ok:true,kind:'data',value};}
function trimPosts<T extends Record<string,unknown>>(data:T,limit:number){
 const posts=Array.isArray(data.posts)?data.posts:[];
 const trimmed=posts.slice(0,limit);
 const last=trimmed.at(-1) as {eaten_at?:unknown;id?:unknown}|undefined;
 const next=posts.length>limit&&typeof last?.eaten_at==='string'&&typeof last?.id==='string'?{before:last.eaten_at,before_id:last.id}:null;
 const {nextCursor:_,...rest}=data;
 return {...rest,posts:trimmed,next};
}
async function readOwnerPhoto(db:SupabaseClient,actor:string,post:string,media:string,path:string){
 const key=process.env.SUPABASE_SECRET_KEY,origin=process.env.NEXT_PUBLIC_SUPABASE_URL;
 if(!key||!origin)throw new AgentError('ownerMcpPhotoUnavailable',503);
 // The store fetch lives inside the read callback, so a refused inspection
 // never downloads the photo at all. The 15-second timer stays armed until
 // the bytes are read, so an abort at the limit reads as a 503, never a 404.
 const read=async()=>{
  const store=await withR2Reads(serviceMediaStore(db,{origin,headers:{apikey:key,Authorization:'Bearer '+key}}));
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{
   const result=await store.get(path,{maxBytes:MAX_ORIGINAL_PHOTO_BYTES,signal:controller.signal});
   if(result.error){const status=controller.signal.aborted?503:mediaReadFailureStatus(result.error);throw new AgentError(status===404?'ownerMcpNotFound':'ownerMcpPhotoUnavailable',status);}
   const type=result.data.headers.get('content-type')?.split(';')[0];
   if(!type||!['image/webp','image/jpeg','image/png'].includes(type)){await result.data.body?.cancel();throw new AgentError('ownerMcpNotFound',404);}
   try{return {bytes:new Uint8Array(await result.data.arrayBuffer()),type};}
   catch{throw new AgentError('ownerMcpPhotoUnavailable',503);}
  }catch(error){
   if(error instanceof AgentError)throw error;
   throw new AgentError('ownerMcpPhotoUnavailable',503);
  }finally{clearTimeout(timer);}
 };
 try{return await inspectOriginalPhoto(db,actor,post,media,path,read);}
 catch(error){if(error instanceof AgentError)throw error;throw new AgentError('ownerMcpNotFound',404);}
}
async function runOwnerTool(identity:AgentIdentity,name:unknown,args:OwnerArgs,db:SupabaseClient):Promise<OwnerToolResult>{
 if(!args||typeof args!=='object'||Array.isArray(args))throw invalid();
 const base={p_actor:identity.userId,p_token:identity.tokenId};
 switch(name){
  case 'overview':{
   const from=instant(args.from,true),until=instant(args.until,true);
   const span=Date.parse(until)-Date.parse(from);
   if(span<=0||span>OWNER_LIMITS.overviewDays*86400000)throw new AgentError('route_9588923e9714',400);
   const zone=optionalText(args.time_zone,100)??'UTC';
   const data=await rpc(db,'owner_mcp_overview',{...base,p_tool:'overview',p_from:new Date(from).toISOString(),p_until:new Date(until).toISOString(),p_zone:zone});
   return textResult(data);
  }
  case 'list_people':{
   const search=optionalText(args.search,120)??'';
   const filter=args.filter===undefined?'everyone':args.filter;
   if(typeof filter!=='string'||!['joined','active','errors','everyone'].includes(filter))throw invalid();
   const page=integer(args.page,1,OWNER_LIMITS.pageMaximum,1);
   const zone=optionalText(args.time_zone,100)??'UTC';
   const data=await rpc(db,'owner_mcp_list_people',{...base,p_tool:'list_people',p_filter:filter,p_search:search,p_page:page,p_zone:zone,p_now:new Date().toISOString()});
   return textResult(data);
  }
  case 'get_person':{
   const target=uuid(args.id),limit=integer(args.limit,1,50,12);
   const data=await rpc<Record<string,unknown>>(db,'owner_mcp_get_person',{...base,p_tool:'get_person',p_target:target,p_limit:limit});
   const {next:_,...person}=trimPosts(data,limit);
   return textResult(person);
  }
  case 'list_meals':{
   const person=args.person_id===undefined||args.person_id===null?null:uuid(args.person_id);
   const from=args.from===undefined||args.from===null?null:instant(args.from,true);
   const until=args.until===undefined||args.until===null?null:instant(args.until,true);
   if(from&&until&&Date.parse(until)<=Date.parse(from))throw new AgentError('route_9588923e9714',400);
   const visibility=args.visibility===undefined||args.visibility===null?null:args.visibility;
   if(visibility!==null&&(typeof visibility!=='string'||!['only_me','followers','everyone'].includes(visibility)))throw invalid();
   const status=args.status===undefined||args.status===null?null:args.status;
   if(status!==null&&(typeof status!=='string'||!['queued','processing','needs_input','ready','failed'].includes(status)))throw invalid();
   const page=integer(args.page,1,OWNER_LIMITS.pageMaximum,1),limit=integer(args.limit,1,OWNER_LIMITS.pageSizeMaximum,50);
   const data=await rpc(db,'owner_mcp_list_meals',{...base,p_tool:'list_meals',p_user:person,p_from:from?new Date(from).toISOString():null,p_until:until?new Date(until).toISOString():null,p_visibility:visibility,p_status:status,p_page:page,p_limit:limit});
   return textResult(data);
  }
  case 'get_meal':{
   const id=uuid(args.id);
   const data=await rpc(db,'owner_mcp_get_meal',{...base,p_tool:'get_meal',p_post:id});
   return textResult(data);
  }
  case 'get_photo':{
   const post=uuid(args.post_id),media=uuid(args.media_id);
   const data=await rpc<{storage_path?:unknown}>(db,'owner_mcp_read_photo',{...base,p_tool:'get_photo',p_post:post,p_media:media});
   if(typeof data.storage_path!=='string'||!data.storage_path)throw new AgentError('ownerMcpNotFound',404);
   const photo=await readOwnerPhoto(db,identity.userId,post,media,data.storage_path);
   return {ok:true,kind:'photo',bytes:photo.bytes,type:photo.type};
  }
  case 'get_feed':{
   const target=uuid(args.person_id);
   const {before,beforeId}=pair(args.before,args.before_id,uuid);
   const limit=integer(args.limit,1,50,20);
   const data=await rpc<Record<string,unknown>>(db,'owner_mcp_get_feed',{...base,p_tool:'get_feed',p_target:target,p_before:before,p_before_id:beforeId,p_limit:limit});
   return textResult(trimPosts(data,limit));
  }
  case 'list_errors':{
   const page=integer(args.page,1,OWNER_LIMITS.pageMaximum,1);
   const now=args.now===undefined||args.now===null?new Date().toISOString():new Date(instant(args.now)).toISOString();
   const data=await rpc(db,'owner_mcp_list_errors',{...base,p_tool:'list_errors',p_page:page,p_now:now});
   return textResult(data);
  }
  case 'list_jobs':{
   const status=args.status===undefined||args.status===null?null:args.status;
   if(status!==null&&(typeof status!=='string'||!['queued','running','finished','error'].includes(status)))throw invalid();
   const kind=optionalText(args.kind,60);
   const post=args.post_id===undefined||args.post_id===null?null:uuid(args.post_id);
   const page=integer(args.page,1,OWNER_LIMITS.pageMaximum,1),limit=integer(args.limit,1,OWNER_LIMITS.pageSizeMaximum,50);
   const data=await rpc(db,'owner_mcp_list_jobs',{...base,p_tool:'list_jobs',p_status:status,p_kind:kind,p_post_id:post,p_page:page,p_limit:limit});
   return textResult(data);
  }
  case 'list_reports':{
   const post=args.post_id===undefined||args.post_id===null?null:uuid(args.post_id);
   const {before,beforeId}=pair(args.before,args.before_id,uuid);
   const limit=integer(args.limit,1,50,25);
   const data=await rpc<unknown[]>(db,'owner_mcp_list_reports',{...base,p_tool:'list_reports',p_post_id:post,p_before:before,p_before_id:beforeId,p_limit:limit});
   const rows=Array.isArray(data)?data:[];
   const trimmed=rows.slice(0,limit);
   const last=trimmed.at(-1) as {created_at?:unknown;id?:unknown}|undefined;
   const next=rows.length>limit&&typeof last?.created_at==='string'&&typeof last?.id==='string'?{before:last.created_at,before_id:last.id}:null;
   return textResult({reports:trimmed,next});
  }
  case 'read_audit':{
   const before=args.before===undefined||args.before===null?null:instant(args.before);
   const beforeIdRaw=args.before_id===undefined||args.before_id===null?null:args.before_id;
   if(beforeIdRaw!==null&&(typeof beforeIdRaw!=='string'||!/^[1-9][0-9]{0,18}$/.test(beforeIdRaw)))throw invalid();
   if((before===null)!==(beforeIdRaw===null))throw invalid();
   const limit=integer(args.limit,1,OWNER_LIMITS.pageSizeMaximum,50);
   const data=await rpc<{entries?:unknown[]}>(db,'owner_mcp_read_audit',{...base,p_tool:'read_audit',p_before:before,p_before_id:beforeIdRaw,p_limit:limit});
   const rows=Array.isArray(data.entries)?data.entries:[];
   const trimmed=rows.slice(0,limit);
   const last=trimmed.at(-1) as {viewed_at?:unknown;id?:unknown}|undefined;
   const next=rows.length>limit&&last&&typeof last.viewed_at==='string'&&last.id!==undefined?{before:last.viewed_at,before_id:String(last.id)}:null;
   return textResult({entries:trimmed,next});
  }
  case 'list_tables':{
   await auditOnly(db,{...base,p_tool:'list_tables',p_surface:'tables',p_target:null,p_object:null});
   return textResult(tableListing());
  }
  case 'read_table':{
   const resolved=resolveReadTable(args.table,args.columns,args.filters);
   const page=integer(args.page,1,OWNER_LIMITS.pageMaximum,1),limit=integer(args.limit,1,OWNER_LIMITS.pageSizeMaximum,50);
   const data=await rpc(db,'owner_mcp_read_table',{...base,p_tool:'read_table',p_table:resolved.table,p_columns:resolved.columns,p_filters:resolved.filters,p_page:page,p_limit:limit});
   return textResult(data);
  }
  default:throw new AgentError('route_31ddb0abd2ff');
 }
}

/** Run one owner tool and return a structured result instead of throwing. */
export async function callOwnerTool(identity:AgentIdentity,name:unknown,args:OwnerArgs,db:SupabaseClient=createAdminClient()):Promise<OwnerToolResult>{
 try{return await runOwnerTool(identity,name,args,db);}
 catch(failure){
  if(failure instanceof AgentError)return {ok:false,code:failure.message_code,status:failure.status};
  return {ok:false,code:'route_91d213c5adb6',status:500};
 }
}
