import {AGENT_LIMITS,AGENT_ERROR_STATUS} from './contract';
import type {ApiMessageCode} from '@/i18n/api-codes';
import {machineMessage} from '@/i18n/machine-messages';
import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import type { SupabaseClient } from '@supabase/supabase-js';
export type AgentAccessKind='token'|'link'|'owner';
export type AgentMode = 'read_only'|'read_write';
export type AgentIdentity = { userId: string; tokenId: string; mode:AgentMode };
export const AGENT_RESPONSE_HEADERS={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'} as const;
export function redactAgentSecrets(value:string):string{return value.replace(/\/mcp\/owner\/k\/[^/?#\s]+/g,'/mcp/owner/k/[redacted]').replace(/\/mcp\/k\/[^/?#\s]+/g,'/mcp/k/[redacted]').replace(/\/agent\/[^/?#\s]+/g,'/agent/[redacted]').replace(/mfa_(?:live|read|own)_[A-Za-z0-9]{32}/g,'[redacted]');}
export function requireAgentWrite(identity:AgentIdentity){if(identity.mode!=='read_write')throw new AgentError('agentReadOnly',403);}
export class AgentError extends Error { constructor(readonly message_code: ApiMessageCode, public status:number = AGENT_ERROR_STATUS.invalid) { super(machineMessage(message_code)); } }
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export function randomToken(mode:AgentMode='read_write',kind:AgentAccessKind='token'): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const prefix=kind==='owner'?'mfa_own_':mode==='read_only'?'mfa_read_':'mfa_live_';
  const length=prefix.length+32;
  let token = prefix;
  // Rejection sampling keeps all 62 characters equally likely.
  while (token.length < length) for (const byte of crypto.getRandomValues(new Uint8Array(48))) {
    if (byte < 248 && token.length < length) token += alphabet[byte % 62];
  }
  return token;
}
export async function createToken(userId: string, name: string, db: SupabaseClient = createAdminClient(),mode:AgentMode='read_write',kind:AgentAccessKind='token') {
  if((kind!=='token'&&kind!=='link'&&kind!=='owner')||((kind==='link'||kind==='owner')&&mode!=='read_only'))throw new AgentError('agentModeInvalid');
  if(mode!=='read_only'&&mode!=='read_write')throw new AgentError('agentModeInvalid');
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 40 || name.includes('\0')) throw new AgentError("route_5e56bcb7c8d1");
  const token = randomToken(mode,kind);
  const { data, error } = await db.from('agent_tokens').insert({ user_id: userId, name: name.trim(),mode,access_kind:kind, token_hash: hashToken(token), token_last4: token.slice(-4) }).select('id,name,expires_at').single();
  if (error?.code === 'P4290') throw new AgentError('agentConnectionLimit', 429);
  if (error || !data) throw new AgentError("route_e9844fc0e758", AGENT_ERROR_STATUS.unavailable);
  if(kind==='link'&&(!data.expires_at||!Number.isFinite(Date.parse(data.expires_at))))throw new AgentError('route_e9844fc0e758',503);
  return { id: data.id as string, name: data.name as string, token,mode,access_kind:kind,expires_at:(data.expires_at??null) as string|null };
}
/** Count each JSON-RPC batch entry, rather than allowing a batch to bypass the
 * same 60-call limit as the HTTP API. No operation runs on a refused batch. */
export async function authenticateBearer(request: Request, calls = 1, db: SupabaseClient = createAdminClient()): Promise<AgentIdentity> {
  const match = /^Bearer (mfa_(?:live|read)_[A-Za-z0-9]{32})$/i.exec(request.headers.get('authorization') ?? '');
  if (!match) throw new AgentError("route_9ebe5656058e", AGENT_ERROR_STATUS.unauthorized);
  return authenticateToken(match[1],calls,db,false);
}
export async function authenticateAddressKey(key:unknown,calls=1,db:SupabaseClient=createAdminClient()):Promise<AgentIdentity>{
 if(typeof key!=='string'||!/^mfa_(?:live|read)_[A-Za-z0-9]{32}$/.test(key))throw new AgentError('route_9ebe5656058e',401);
 return authenticateToken(key,calls,db,true);
}
export async function authenticateLinkKey(key:unknown,calls=1,db:SupabaseClient=createAdminClient()):Promise<AgentIdentity>{
 if(typeof key!=='string'||!/^mfa_read_[A-Za-z0-9]{32}$/.test(key))throw new AgentError('route_9ebe5656058e',401);
 return authenticateToken(key,calls,db,true,true);
}
/** #1807: the owner connection's address carries an `mfa_own_` key. Only that
 * kind authenticates here; a person's token or link never reaches owner tools. */
export async function authenticateOwnerKey(key:unknown,calls=1,db:SupabaseClient=createAdminClient()):Promise<AgentIdentity>{
 if(typeof key!=='string'||!/^mfa_own_[A-Za-z0-9]{32}$/.test(key))throw new AgentError('route_9ebe5656058e',401);
 return authenticateToken(key,calls,db,true,false,true);
}
export async function authenticateOwnerBearer(request:Request,calls=1,db:SupabaseClient=createAdminClient()):Promise<AgentIdentity>{
 const match=/^Bearer (mfa_own_[A-Za-z0-9]{32})$/i.exec(request.headers.get('authorization')??'');
 if(!match)throw new AgentError('route_9ebe5656058e',AGENT_ERROR_STATUS.unauthorized);
 return authenticateToken(match[1],calls,db,false,false,true);
}
async function authenticateToken(token:string,calls:number,db:SupabaseClient,address:boolean,linkOnly=false,ownerOnly=false):Promise<AgentIdentity>{
  const { data, error } = await db.from('agent_tokens').select('id,user_id,revoked_at,mode,access_kind,expires_at').eq('token_hash', hashToken(token)).maybeSingle();
  if (error) throw new AgentError("route_eae7adbc54c7", AGENT_ERROR_STATUS.unavailable);
  if (!data || data.revoked_at || (data.expires_at!==null&&Date.parse(data.expires_at)<=Date.now())) throw new AgentError("route_9ebe5656058e", AGENT_ERROR_STATUS.unauthorized);
  if((data.access_kind!=='token'&&data.access_kind!=='link'&&data.access_kind!=='owner')||(data.access_kind==='link'&&(data.mode!=='read_only'||!data.expires_at||!Number.isFinite(Date.parse(data.expires_at))))||(data.access_kind==='token'&&data.expires_at!==null)||(data.access_kind==='owner'&&(data.mode!=='read_only'||data.expires_at!==null)))throw new AgentError('route_eae7adbc54c7',503);
  if(data.mode!=='read_only'&&data.mode!=='read_write')throw new AgentError('route_eae7adbc54c7',503);
  const expectedPrefix=data.access_kind==='owner'?'mfa_own_':data.mode==='read_only'?'mfa_read_':'mfa_live_';
  if(!token.startsWith(expectedPrefix))throw new AgentError('route_9ebe5656058e',401);
  // #1807: the owner kind works only on the owner address; any other kind never does.
  if(ownerOnly&&data.access_kind!=='owner')throw new AgentError('route_9ebe5656058e',401);
  if(!ownerOnly&&data.access_kind==='owner')throw new AgentError('route_9ebe5656058e',401);
  if(linkOnly&&data.access_kind!=='link')throw new AgentError('route_9ebe5656058e',401);
  // #1807: an owner key works only while its account holds the owner role.
  if(ownerOnly){
    const {data:profile,error:profileError}=await db.from('profiles').select('role').eq('id',data.user_id).maybeSingle();
    if(profileError)throw new AgentError('route_eae7adbc54c7',AGENT_ERROR_STATUS.unavailable);
    if(!profile||profile.role!=='owner')throw new AgentError('route_9ebe5656058e',401);
  }
  if(address&&data.mode!=='read_only')throw new AgentError('agentAddressReadOnly',403);
  const increment = Math.min(Math.max(calls, 1), AGENT_LIMITS.callsPerMinute + 1);
  const { data: allowed, error: hitError } = await db.rpc('agent_hit', { p_token_id: data.id, p_limit: AGENT_LIMITS.callsPerMinute, p_increment: increment });
  if(hitError?.code==='PT401')throw new AgentError('route_9ebe5656058e',401);
  if (hitError) throw new AgentError("route_3e6b7ba7b910", AGENT_ERROR_STATUS.unavailable);
  if (!allowed || calls > AGENT_LIMITS.callsPerMinute) throw new AgentError("route_802600d12446", AGENT_ERROR_STATUS.rateLimited);
  // agent_hit checks revocation, consumes the whole batch and records last use
  // under one token lock, rather than one RPC per entry plus a second write.
  return { userId: data.user_id, tokenId: data.id,mode:data.mode };
}
export async function revokeToken(db: SupabaseClient, id: string): Promise<void> {
  const { data, error } = await db.from('agent_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null).select('id').maybeSingle();
  if (error || !data) throw new AgentError("route_4441b4b45947", AGENT_ERROR_STATUS.notFound);
}
/** Revoke one of the signed-in owner's owner-kind connections. */
export async function revokeOwnerToken(db: SupabaseClient, {userId,tokenId}: {userId:string;tokenId:string}): Promise<{ok:true}|{ok:false;reason:'not_found'|'unavailable'}> {
  const { data, error } = await db.from('agent_tokens').select('id').eq('id',tokenId).eq('user_id',userId).eq('access_kind','owner').maybeSingle();
  if (error) return {ok:false,reason:'unavailable'};
  if (!data) return {ok:false,reason:'not_found'};
  try { await revokeToken(db,tokenId); } catch (failure) {
    return {ok:false,reason:failure instanceof AgentError && failure.status === AGENT_ERROR_STATUS.notFound ? 'not_found' : 'unavailable'};
  }
  return {ok:true};
}
export function agentErrorResponse(error: unknown): Response {
  if (error instanceof SyntaxError) return Response.json({ error: machineMessage("route_f60c824125e6") }, { status: AGENT_ERROR_STATUS.invalid,headers:AGENT_RESPONSE_HEADERS });
  return Response.json({ error: error instanceof AgentError ? redactAgentSecrets(error.message) : machineMessage("route_91d213c5adb6") }, { status: error instanceof AgentError ? error.status : AGENT_ERROR_STATUS.internal, headers:AGENT_RESPONSE_HEADERS });
}
