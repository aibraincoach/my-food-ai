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
