import {AGENT_LIMITS,AGENT_ERROR_STATUS} from './contract';
import type {ApiMessageCode} from '@/i18n/api-codes';
import {machineMessage} from '@/i18n/machine-messages';
import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import type { SupabaseClient } from '@supabase/supabase-js';
export type AgentAccessKind='token'|'link'|'oauth';
/** read_add: an OAuth connection (Round 51) may list, read and log meals, never correct them. */
export type AgentMode = 'read_only'|'read_write'|'read_add';
/** What the Agents page can make: OAuth connections come only from the token endpoint. */
export type KeyMode=Exclude<AgentMode,'read_add'>;
export type KeyKind=Exclude<AgentAccessKind,'oauth'>;
export type AgentIdentity = { userId: string; tokenId: string; mode:AgentMode };
export const AGENT_RESPONSE_HEADERS={'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'} as const;
export function redactAgentSecrets(value:string):string{return value.replace(/\/mcp\/k\/[^/?#\s]+/g,'/mcp/k/[redacted]').replace(/\/agent\/[^/?#\s]+/g,'/agent/[redacted]').replace(/mfa_(?:live|read|oauth|refresh|code)_[A-Za-z0-9]{32}/g,'[redacted]');}
export function requireAgentWrite(identity:AgentIdentity){if(identity.mode!=='read_write')throw new AgentError('agentReadOnly',403);}
/** Logging a meal is allowed to full keys and to OAuth connections (meals:read_add). */
export function requireAgentAdd(identity:AgentIdentity){if(identity.mode!=='read_write'&&identity.mode!=='read_add')throw new AgentError('agentReadOnly',403);}
export class AgentError extends Error { constructor(readonly message_code: ApiMessageCode, public status:number = AGENT_ERROR_STATUS.invalid) { super(machineMessage(message_code)); } }
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
export function randomToken(mode:AgentMode='read_write'): string {
  return randomSecret(mode==='read_only'?'mfa_read_':mode==='read_add'?'mfa_oauth_':'mfa_live_');
}
/** A prefix plus 32 characters from 62, equally likely (rejection sampling). */
export function randomSecret(prefix:string):string{
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let token = prefix;const length=prefix.length+32;
  while (token.length < length) for (const byte of crypto.getRandomValues(new Uint8Array(48))) {
    if (byte < 248 && token.length < length) token += alphabet[byte % 62];
  }
  return token;
}
/** Keys and links made on the Agents page; OAuth connections are made only by the token endpoint. */
export async function createToken(userId: string, name: string, db: SupabaseClient = createAdminClient(),mode:KeyMode='read_write',kind:KeyKind='token') {
  if((kind!=='token'&&kind!=='link')||(kind==='link'&&mode!=='read_only'))throw new AgentError('agentModeInvalid');
  if(mode!=='read_only'&&mode!=='read_write')throw new AgentError('agentModeInvalid');
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 40 || name.includes('\0')) throw new AgentError("route_5e56bcb7c8d1");
  const token = randomToken(mode);
  const { data, error } = await db.from('agent_tokens').insert({ user_id: userId, name: name.trim(),mode,access_kind:kind, token_hash: hashToken(token), token_last4: token.slice(-4) }).select('id,name,expires_at').single();
  if (error || !data) throw new AgentError("route_e9844fc0e758", AGENT_ERROR_STATUS.unavailable);
  if(kind==='link'&&(!data.expires_at||!Number.isFinite(Date.parse(data.expires_at))))throw new AgentError('route_e9844fc0e758',503);
  return { id: data.id as string, name: data.name as string, token,mode,access_kind:kind,expires_at:(data.expires_at??null) as string|null };
}
/** Count each JSON-RPC batch entry, rather than allowing a batch to bypass the
 * same 60-call limit as the HTTP API. No operation runs on a refused batch. */
export async function authenticateBearer(request: Request, calls = 1, db: SupabaseClient = createAdminClient()): Promise<AgentIdentity> {
  const header=request.headers.get('authorization') ?? '';
  // An OAuth connection reaches /mcp only (meals:read_add); every other route refuses it.
  if(/^Bearer mfa_oauth_[A-Za-z0-9]{32}$/i.test(header))throw new AgentError('agentReadOnly',403);
  const match = /^Bearer (mfa_(?:live|read)_[A-Za-z0-9]{32})$/i.exec(header);
  if (!match) throw new AgentError("route_9ebe5656058e", AGENT_ERROR_STATUS.unauthorized);
  return authenticateToken(match[1],calls,db,false);
}
/** /mcp only: also accepts an OAuth connection's access token. Every other
 * route uses authenticateBearer, which refuses it. */
export async function authenticateMcpBearer(request: Request, calls = 1, db: SupabaseClient = createAdminClient()): Promise<AgentIdentity> {
  const match = /^Bearer (mfa_(?:live|read|oauth)_[A-Za-z0-9]{32})$/i.exec(request.headers.get('authorization') ?? '');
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
async function authenticateToken(token:string,calls:number,db:SupabaseClient,address:boolean,linkOnly=false):Promise<AgentIdentity>{
  const { data, error } = await db.from('agent_tokens').select('id,user_id,revoked_at,mode,access_kind,expires_at').eq('token_hash', hashToken(token)).maybeSingle();
  if (error) throw new AgentError("route_eae7adbc54c7", AGENT_ERROR_STATUS.unavailable);
  if (!data || data.revoked_at || (data.expires_at!==null&&Date.parse(data.expires_at)<=Date.now())) throw new AgentError("route_9ebe5656058e", AGENT_ERROR_STATUS.unauthorized);
  if((data.access_kind!=='token'&&data.access_kind!=='link'&&data.access_kind!=='oauth')||(data.access_kind==='link'&&(data.mode!=='read_only'||!data.expires_at||!Number.isFinite(Date.parse(data.expires_at))))||(data.access_kind==='token'&&data.expires_at!==null)||(data.access_kind==='oauth'&&(data.mode!=='read_add'||!data.expires_at||!Number.isFinite(Date.parse(data.expires_at)))))throw new AgentError('route_eae7adbc54c7',503);
  if(data.mode!=='read_only'&&data.mode!=='read_write'&&data.mode!=='read_add')throw new AgentError('route_eae7adbc54c7',503);
  if(token.startsWith('mfa_read_')!==(data.mode==='read_only')||token.startsWith('mfa_oauth_')!==(data.access_kind==='oauth'))throw new AgentError('route_9ebe5656058e',401);
  if(linkOnly&&data.access_kind!=='link')throw new AgentError('route_9ebe5656058e',401);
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
export function agentErrorResponse(error: unknown): Response {
  if (error instanceof SyntaxError) return Response.json({ error: machineMessage("route_f60c824125e6") }, { status: AGENT_ERROR_STATUS.invalid,headers:AGENT_RESPONSE_HEADERS });
  return Response.json({ error: error instanceof AgentError ? redactAgentSecrets(error.message) : machineMessage("route_91d213c5adb6") }, { status: error instanceof AgentError ? error.status : AGENT_ERROR_STATUS.internal, headers:AGENT_RESPONSE_HEADERS });
}
