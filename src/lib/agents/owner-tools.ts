import {AGENT_LIMITS} from './contract';
export const OWNER_LIMITS={pageSizeMaximum:100,pageMaximum:100000,overviewDays:92} as const;
const object=(properties:Record<string,unknown>,required:string[]=[])=>({type:'object',properties,required,additionalProperties:false});
const id={type:'string',format:'uuid',description:'UUID'};
const page={type:'integer',minimum:1,maximum:OWNER_LIMITS.pageMaximum,default:1};
const limit=(maximum:number=OWNER_LIMITS.pageSizeMaximum,fallback:number=50)=>({type:'integer',minimum:1,maximum,default:fallback});
const stamp={type:'string',description:'ISO date-time or date'};
/** #1807 owner-only read tools. Every tool is read-only; none writes or changes data. */
export const OWNER_TOOLS=[
 {name:'overview',description:'App overview for a date range of at most 92 days: accounts, people who logged meals, meals by entry kind and audience, follows, likes, comments, link opens, errors and jobs per day. "until" is not included; a date without a time means midnight UTC; for one whole day, send the next day as "until" (for example from 2026-12-19, until 2026-12-20).',inputSchema:object({from:stamp,until:stamp,time_zone:{type:'string',minLength:1,maxLength:100,default:'UTC'}},['from','until'])},
 {name:'list_people',description:'Search and page people with joined, active and error counts.',inputSchema:object({search:{type:'string',maxLength:120,default:''},filter:{type:'string',enum:['joined','active','errors','everyone'],default:'everyone'},page,time_zone:{type:'string',minLength:1,maxLength:100,default:'UTC'}})},
 {name:'get_person',description:'Read one person: profile, email, sign-up date, last activity, counts, recent meals and agent connections without secrets.',inputSchema:object({id,limit:limit(50,12)},['id'])},
 {name:'list_meals',description:'List meals newest eaten_at first, filtered by person, date range, audience or state. "until" is not included; a date without a time means midnight UTC; for one whole day, send the next day as "until" (for example from 2026-12-19, until 2026-12-20).',inputSchema:object({person_id:id,from:stamp,until:stamp,visibility:{type:'string',enum:['only_me','followers','everyone']},status:{type:'string',enum:['queued','processing','needs_input','ready','failed']},page,limit:limit()})},
 {name:'get_meal',description:'Read one meal: items, nutrition, photos list, comments, replies, likes and model calls. Outline and mask fields are not returned.',inputSchema:object({id},['id'])},
 {name:'get_photo',description:'Read one meal photo as image content through the same screened, audited photo read the admin console uses.',inputSchema:object({post_id:id,media_id:id},['post_id','media_id'])},
 {name:'get_feed',description:'Read what a named person sees on Home.',inputSchema:object({person_id:id,before:stamp,before_id:id,limit:limit(50,20)},['person_id'])},
 {name:'list_errors',description:'List grouped errors from the last 24 hours.',inputSchema:object({page,now:stamp})},
 {name:'list_jobs',description:'List background jobs newest first, filtered by status, kind or post.',inputSchema:object({status:{type:'string',enum:['queued','running','finished','error']},kind:{type:'string',maxLength:60},post_id:id,page,limit:limit()})},
 {name:'list_reports',description:'List meal reports newest first, optionally for one post.',inputSchema:object({post_id:id,before:stamp,before_id:id,limit:limit(50,25)})},
 {name:'read_audit',description:'Read the admin and agent audit log newest first.',inputSchema:object({before:stamp,before_id:{type:'string',pattern:'^[1-9][0-9]{0,18}$'},limit:limit(100,50)})},
 {name:'list_tables',description:'List the tables and non-secret columns available to read_table.',inputSchema:object({})},
 {name:'read_table',description:'Read rows from one allowlisted table with column filters and paging. Secret columns are never returned and unlisted tables are refused.',inputSchema:object({table:{type:'string',minLength:1,maxLength:64},columns:{type:'array',items:{type:'string',minLength:1,maxLength:64},minItems:1,maxItems:100},filters:{type:'object',additionalProperties:{type:['string','number','boolean','null']}},page,limit:limit()},['table'])},
];
export const OWNER_TOOL_NAMES:readonly string[]=OWNER_TOOLS.map(tool=>tool.name);
export const OWNER_TOOL_MAX_ROWS=OWNER_LIMITS.pageSizeMaximum;
export const OWNER_BODY_BYTES=AGENT_LIMITS.bodyBytes;
