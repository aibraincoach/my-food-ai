import {SITE_URL} from '@/lib/brand';
export const OWNER_CONNECTION_KEY=/^mfa_own_[A-Za-z0-9]{32}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type OwnerAgentConnection={id:string;name:string;token_last4:string;created_at:string;last_used_at:string|null;revoked_at:string|null};
/** The owner connection's address carries its key, like Profile > Agents links.
 * It is distinct from a person's /mcp/k address and shown only once. */
export function ownerConnectionAddress(key:string,origin:string=SITE_URL):string{
 if(typeof key!=='string'||!OWNER_CONNECTION_KEY.test(key))throw new Error('Invalid owner connection key');
 return origin.replace(/\/$/,'')+'/mcp/owner/k/'+encodeURIComponent(key);
}
const stamp=(value:unknown):string=>{if(typeof value!=='string'||!Number.isFinite(Date.parse(value)))throw Error('Invalid owner connection time');return value;};
const optionalStamp=(value:unknown):string|null=>value===null?null:stamp(value);
/** List projection: never includes the token, its hash, or any secret field. */
export function projectOwnerAgentConnection(value:unknown):OwnerAgentConnection{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid owner connection');
 const row=value as Record<string,unknown>;
 if(typeof row.id!=='string'||!UUID.test(row.id))throw Error('Invalid owner connection id');
 if(typeof row.name!=='string'||!row.name.trim()||[...row.name].length>40)throw Error('Invalid owner connection name');
 if(typeof row.token_last4!=='string'||!/^[A-Za-z0-9]{4}$/.test(row.token_last4))throw Error('Invalid owner connection suffix');
 return {id:row.id,name:row.name,token_last4:row.token_last4,created_at:stamp(row.created_at),last_used_at:optionalStamp(row.last_used_at),revoked_at:optionalStamp(row.revoked_at)};
}
export function projectOwnerAgentConnections(value:unknown):OwnerAgentConnection[]{
 if(!Array.isArray(value))throw Error('Invalid owner connection list');
 return value.map(projectOwnerAgentConnection);
}
export function ownerConnectionDate(value:string,zone:string):string{
 return new Intl.DateTimeFormat('en',{timeZone:zone,month:'short',day:'numeric'}).format(new Date(value));
}
export function ownerLastUsedText(value:string|null,zone:string,now=new Date()):string|null{
 if(value===null)return null;
 const date=new Date(value),day=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
 const current=day.format(date),today=day.format(now);
 if(current===today){
  const time=new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'}).format(date);
  return 'today, '+time;
 }
 return new Intl.DateTimeFormat('en',{timeZone:zone,month:'short',day:'numeric'}).format(date);
}
