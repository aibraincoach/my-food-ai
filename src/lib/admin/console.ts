import 'server-only';
import {notFound} from 'next/navigation';
import {requireOwner} from './owner';
import {createAdminClient} from '@/lib/supabase/admin';
import {adminUuid,record,list} from './content-projection';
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
export const readConsolePeople=(filter:ConsoleFilter,search:string,page:number,zone:string,signal:AbortSignal)=>read('admin_console_people',{p_filter:filter,p_search:search,p_page:page,p_zone:zone,p_now:new Date().toISOString()},projectConsolePeople,signal);
export const readConsolePerson=(target:string,posts:string[],signal:AbortSignal)=>read('admin_console_person',{p_target:target,p_posts:posts},projectConsolePerson,signal);
export const readConsoleErrors=(page:number,signal:AbortSignal)=>read('admin_console_error_page',{p_page:page,p_now:new Date().toISOString()},projectConsoleErrors,signal);
export function projectConsoleAccess(value:unknown){return list(value,10000).map(value=>{const p=record(value);if(p.role!=='admin'&&p.role!=='owner')throw Error('Invalid role');if(p.added_by_owner!==null&&typeof p.added_by_owner!=='boolean')throw Error('Invalid grant');return{id:uuid(p.id),handle:optional(p.handle),display_name:optional(p.display_name),role:p.role as 'admin'|'owner',since:p.since===null?null:stamp(p.since),added_by_owner:p.added_by_owner===true};});}
export function projectConsoleAudit(value:unknown){const r=record(value);return{total:count(r.total),entries:list(r.entries,50).map(value=>{const e=record(value);if(typeof e.id!=='string'||!/^\d+$/.test(e.id)||e.surface!=='person'&&e.surface!=='feed')throw Error('Invalid audit');return{id:e.id,at:stamp(e.viewed_at),admin:optional(e.admin),admin_handle:optional(e.admin_handle),person_handle:optional(e.person_handle),surface:e.surface as 'person'|'feed'};})};}
export const readConsoleAccess=(signal:AbortSignal)=>read('admin_console_access',{},projectConsoleAccess,signal);
export const readConsoleAudit=(search:string,page:number,signal:AbortSignal)=>read('admin_console_audit',{p_search:search,p_page:page},projectConsoleAudit,signal);
export function consoleAuditTime(value:string,zone:string,now=new Date()){
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}),clock=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}),date=new Date(value),today=day.format(now);
 // Compare civil dates, so a DST boundary does not change Yesterday.
 const parts=day.formatToParts(now),get=(k:string)=>Number(parts.find(p=>p.type===k)?.value),yesterday=new Intl.DateTimeFormat('en-CA',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(Date.UTC(get('year'),get('month')-1,get('day')-1)));
 const current=day.format(date),label=current===today?'Today':current===yesterday?'Yesterday':new Intl.DateTimeFormat('en',{timeZone:zone,dateStyle:'medium'}).format(date);
 return label+' '+clock.format(date);
}
