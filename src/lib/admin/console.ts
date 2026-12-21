import 'server-only';
import {validAdminOpenNonce} from './page-audit';
const pageNonce=(value:string)=>{if(!validAdminOpenNonce(value))notFound();return value;};
import {notFound} from 'next/navigation';
import {requireOwner} from './owner';
import {createAdminClient} from '@/lib/supabase/admin';
import {adminUuid,record,list} from './content-projection';
import {projectOwnerAgentConnections} from '@/lib/agents/owner-connection';
export const consoleFilters=['joined','active','errors','everyone'] as const;
export type ConsoleFilter=typeof consoleFilters[number];
export const consoleFilter=(value:unknown):ConsoleFilter=>consoleFilters.includes(value as ConsoleFilter)?value as ConsoleFilter:'joined';
export function consoleSearch(value:unknown){return typeof value==='string'?value.trim().slice(0,120):'';}
export function consoleHref(filter:ConsoleFilter,search:string,page=1){return '/admin/people?'+new URLSearchParams({filter,q:search,page:String(page)});}
const text=(v:unknown)=>{if(typeof v!=='string')throw Error('Invalid console text');return v;};
const optional=(v:unknown)=>v===null?null:text(v);
const count=(v:unknown)=>{if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0)throw Error('Invalid console count');return v;};
const uuid=(v:unknown)=>{if(!adminUuid(v))throw Error('Invalid console ID');return v;};
const stamp=(v:unknown)=>{const value=text(v);if(!Number.isFinite(Date.parse(value)))throw Error('Invalid console time');return value;};
export function projectConsolePeople(value:unknown){const r=record(value),c=record(r.counts);return {counts:{joined:count(c.joined),active:count(c.active),errors:count(c.errors),everyone:count(c.everyone)},total:count(r.total),people:list(r.people,50).map(value=>{const p=record(value);return{id:uuid(p.id),handle:optional(p.handle),email:optional(p.email),created_at:stamp(p.created_at),last_active:p.last_active===null?null:stamp(p.last_active),meals:count(p.meals),errors:count(p.errors)};})};}
export function projectConsolePerson(value:unknown){const r=record(value);return {comments:count(r.comments),followers:count(r.followers),following:count(r.following),timeline:list(r.timeline,50).map(value=>{const e=record(value);if(!['joined','signin','follow'].includes(String(e.kind)))throw Error('Invalid event');return{id:uuid(e.id),at:stamp(e.at),kind:e.kind as 'joined'|'signin'|'follow',handle:optional(e.handle)};}),meals:list(r.meals,12).map(value=>{const m=record(value);return{id:uuid(m.id),comments:count(m.comments)};})};}
export function projectConsoleErrors(value:unknown){const r=record(value);return {total:count(r.total),errors:list(r.errors,50).map(value=>{const e=record(value);return{id:uuid(e.id),user_id:uuid(e.user_id),post_id:e.post_id===null?null:uuid(e.post_id),at:stamp(e.at),area:text(e.area),count:count(e.count),code:optional(e.code),handle:optional(e.handle)};})};}
async function read<T>(rpc:string,args:Record<string,unknown>,project:(v:unknown)=>T,signal:AbortSignal):Promise<T>{signal.throwIfAborted();const{user}=await requireOwner(signal);signal.throwIfAborted();const{data,error}=await createAdminClient(signal).rpc(rpc,{p_actor:user.id,...args}).abortSignal(signal);signal.throwIfAborted();if(error||!data)notFound();return project(data);}
export const readConsolePeople=(filter:ConsoleFilter,search:string,page:number,zone:string,signal:AbortSignal,nonce:string)=>read('admin_console_people',{p_filter:filter,p_search:search,p_page:page,p_zone:zone,p_now:new Date().toISOString(),p_request_nonce:pageNonce(nonce)},projectConsolePeople,signal);
export const readConsolePerson=(target:string,posts:string[],signal:AbortSignal)=>read('admin_console_person',{p_target:target,p_posts:posts},projectConsolePerson,signal);
export const readConsoleErrors=(page:number,signal:AbortSignal,nonce:string)=>read('admin_console_error_page',{p_page:page,p_now:new Date().toISOString(),p_request_nonce:pageNonce(nonce)},projectConsoleErrors,signal);
export function projectConsoleAccess(value:unknown){return list(value,10000).map(value=>{const p=record(value);if(p.role!=='admin'&&p.role!=='owner')throw Error('Invalid role');if(p.added_by_owner!==null&&typeof p.added_by_owner!=='boolean')throw Error('Invalid grant');return{id:uuid(p.id),handle:optional(p.handle),display_name:optional(p.display_name),role:p.role as 'admin'|'owner',since:p.since===null?null:stamp(p.since),added_by_owner:p.added_by_owner===true};});}
const auditSurfaces=['person','feed','meal','comments','photo','people','trace','errors','overview','reports','access','audit','meals','jobs','tables','table']as const;
export function projectConsoleAudit(value:unknown){const r=record(value);return{total:count(r.total),entries:list(r.entries,50).map(value=>{const e=record(value);if(typeof e.id!=='string'||!/^\d+$/.test(e.id)||!auditSurfaces.includes(e.surface as typeof auditSurfaces[number]))throw Error('Invalid audit');const kind=e.actor_kind===undefined?'user':text(e.actor_kind);if(kind!=='user'&&kind!=='agent'&&kind!=='migration')throw Error('Invalid audit actor');return{id:e.id,at:stamp(e.viewed_at),admin:optional(e.admin),admin_handle:optional(e.admin_handle),person_handle:optional(e.person_handle),surface:e.surface as typeof auditSurfaces[number],actor_kind:kind,tool:e.tool===undefined||e.tool===null?null:text(e.tool),token_name:e.token_name===undefined||e.token_name===null?null:text(e.token_name)};})};}
export const readConsoleAccess=(signal:AbortSignal,nonce:string)=>read('admin_console_access',{p_request_nonce:pageNonce(nonce)},projectConsoleAccess,signal);
export const readConsoleAudit=(search:string,page:number,signal:AbortSignal,nonce:string)=>read('admin_console_audit',{p_search:search,p_page:page,p_request_nonce:pageNonce(nonce)},projectConsoleAudit,signal);

/** #1807 owner-only agent connections: listed without secrets (last four only). */
export async function readOwnerAgentConnections(ownerId:string,signal?:AbortSignal){
 signal?.throwIfAborted();
 const query=createAdminClient(signal).from('agent_tokens').select('id,name,token_last4,created_at,last_used_at,revoked_at').eq('user_id',ownerId).eq('access_kind','owner').order('created_at',{ascending:false});
 const {data,error}=signal?await query.abortSignal(signal):await query;
 signal?.throwIfAborted();
 if(error||!Array.isArray(data))throw Error('Owner connections could not be loaded.');
 return projectOwnerAgentConnections(data);
}

/** #1468: count of wrong-number reports not yet opened (owner/admin only). */
export async function readUnopenedReportCount(signal?:AbortSignal){signal?.throwIfAborted();const{user}=await requireOwner(signal);signal?.throwIfAborted();const query=createAdminClient(signal).rpc('admin_unopened_meal_report_count',{p_actor:user.id});const{data,error}=signal?await query.abortSignal(signal):await query;signal?.throwIfAborted();if(error)throw Error('Unopened report count could not be read.');const n=Number(data);if(!Number.isSafeInteger(n)||n<0)throw Error('Unopened report count could not be read.');return n;}
/** #1468: mark one report opened; returns false if it cannot be marked. */
export async function markReportOpened(reportId:string,signal:AbortSignal){const{user}=await requireOwner(signal);if(!adminUuid(reportId))notFound();const{data,error}=await createAdminClient(signal).rpc('admin_mark_meal_report_opened',{p_actor:user.id,p_report_id:reportId});if(error)throw Error('Report could not be opened.');return data===true;}
/** #1468: one report with its reported snapshot for the open view (audited). */
export async function readAdminReport(reportId:string,signal:AbortSignal){const{user}=await requireOwner(signal);if(!adminUuid(reportId))notFound();const{data,error}=await createAdminClient(signal).rpc('admin_read_report',{p_actor:user.id,p_report_id:reportId});if(error)throw Error('Report could not be read.');if(!data)notFound();const r=record(data);const target=r.target_item_id;const mealOwner=r.meal_owner_id;return{id:uuid(r.id),post_id:uuid(r.post_id),user_id:uuid(r.user_id),handle:optional(r.handle),kind:text(r.kind),reason:text(r.reason),note:text(r.note),created_at:stamp(r.created_at),opened_at:r.opened_at===null?null:stamp(r.opened_at),meal_caption:typeof r.meal_caption==='string'?r.meal_caption:'',meal_deleted:r.meal_deleted===true,meal_owner_id:adminUuid(mealOwner)?uuid(mealOwner):null,meal_photo_id:adminUuid(r.meal_photo_id)?uuid(r.meal_photo_id):null,target_item_id:target===null?null:uuid(target),snapshot:r.snapshot??null};}
