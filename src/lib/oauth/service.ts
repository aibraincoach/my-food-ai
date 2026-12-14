import {createHash} from 'node:crypto';
import type {SupabaseClient} from '@supabase/supabase-js';
import {createAdminClient} from '@/lib/supabase/admin';
import {hashToken,randomSecret} from '@/lib/agents/tokens';
import {fetchOAuthClient,OAuthClientError,type OAuthClient} from './client';
/** A refresh token just rotated away stays usable this long, so a ChatGPT
 * retry after a lost or parallel response gets a fresh pair instead of a
 * revoked connection. 30 s covers a retry with backoff; past it a replay still
 * revokes (RFC 9700 allows a short window). */
export const REFRESH_GRACE_SECONDS=30;
import {MCP_RESOURCE,OAUTH_ISSUER,OAUTH_SCOPE} from './metadata';

/** A checked authorization request. Only a valid client and an exact redirect
 * URI earn a redirect; anything else is shown on our own page (RFC 6749 4.1.2.1). */
export type AuthorizeRequest={client:OAuthClient;redirectUri:string;state:string|null;codeChallenge:string;scope:string;resource:string};
export type AuthorizeCheck={ok:true;request:AuthorizeRequest}|{ok:false;redirect:string|null;error:string};
const CHALLENGE=/^[A-Za-z0-9_-]{43}$/;
const VERIFIER=/^[A-Za-z0-9._~-]{43,128}$/;
export const s256=(verifier:string)=>createHash('sha256').update(verifier).digest('base64url');

/** RFC 9207: iss on every authorization response, success or error. */
export function authorizationRedirect(redirectUri:string,values:Record<string,string|null>):string{
  const url=new URL(redirectUri);
  for(const [key,value] of Object.entries({...values,iss:OAUTH_ISSUER}))if(value!==null)url.searchParams.set(key,value);
  return url.href;
}

export async function checkAuthorizeRequest(params:URLSearchParams,fetcher?:typeof fetch):Promise<AuthorizeCheck>{
  let client:OAuthClient;
  try{client=await fetchOAuthClient(params.get('client_id'),fetcher);}
  catch(error){if(error instanceof OAuthClientError)return {ok:false,redirect:null,error:error.transient?'temporarily_unavailable':'invalid_client'};throw error;}
  const redirectUri=params.get('redirect_uri')??'';
  if(!client.redirectUris.includes(redirectUri))return {ok:false,redirect:null,error:'invalid_redirect_uri'};
  const state=params.get('state');
  const fail=(error:string)=>({ok:false as const,redirect:authorizationRedirect(redirectUri,{error,state}),error});
  if(params.get('response_type')!=='code')return fail('unsupported_response_type');
  const codeChallenge=params.get('code_challenge')??'';
  if(params.get('code_challenge_method')!=='S256'||!CHALLENGE.test(codeChallenge))return fail('invalid_request');
  const scope=params.get('scope')??OAUTH_SCOPE;
  if(scope.split(' ').filter(Boolean).some(item=>item!==OAUTH_SCOPE))return fail('invalid_scope');
  const resource=params.get('resource')??MCP_RESOURCE;
  if(resource!==MCP_RESOURCE)return fail('invalid_target');
  return {ok:true,request:{client,redirectUri,state,codeChallenge,scope:OAUTH_SCOPE,resource}};
}

/** The person approved: a single-use code, valid ten minutes, stored as a hash. */
export async function approveAuthorization(userId:string,request:AuthorizeRequest,db:SupabaseClient=createAdminClient()):Promise<string>{
  const code=randomSecret('mfa_code_');
  const {error}=await db.rpc('oauth_issue_code',{p_user:userId,p_code_hash:hashToken(code),p_client_id:request.client.clientId,p_client_name:request.client.clientName,
    p_redirect:request.redirectUri,p_challenge:request.codeChallenge,p_scope:request.scope,p_resource:request.resource});
  if(error)throw new Error('Authorization could not be saved');
  return authorizationRedirect(request.redirectUri,{code,state:request.state});
}
export const denyAuthorization=(request:AuthorizeRequest)=>authorizationRedirect(request.redirectUri,{error:'access_denied',state:request.state});

export type TokenResult={status:number;body:Record<string,unknown>};
/** Protocol error codes (RFC 6749 5.2), not user-facing text. */
export const INVALID_REQUEST:TokenResult={status:400,body:{error:'invalid_request'}};
const tokenError=(error:string,status=400):TokenResult=>({status,body:{error}});
function issued(access:string,refresh:string):TokenResult{
  return {status:200,body:{access_token:access,token_type:'Bearer',expires_in:3600,refresh_token:refresh,scope:OAUTH_SCOPE}};
}
/** RFC 6749 token endpoint for public clients (auth method none, PKCE). */
export async function exchangeToken(form:URLSearchParams,db:SupabaseClient=createAdminClient()):Promise<TokenResult>{
  const clientId=form.get('client_id');
  if(!clientId)return tokenError('invalid_client',401);
  const resource=form.get('resource');
  if(resource!==null&&resource!==MCP_RESOURCE)return tokenError('invalid_target');
  const access=randomSecret('mfa_oauth_'),refresh=randomSecret('mfa_refresh_');
  if(form.get('grant_type')==='authorization_code'){
    const code=form.get('code')??'',verifier=form.get('code_verifier')??'',redirectUri=form.get('redirect_uri')??'';
    if(!code||!VERIFIER.test(verifier)||!redirectUri)return tokenError('invalid_request');
    const {data,error}=await db.rpc('oauth_exchange_code',{p_code_hash:hashToken(code),p_client_id:clientId,p_redirect:redirectUri,p_challenge:s256(verifier),
      p_resource:resource??MCP_RESOURCE,p_access_hash:hashToken(access),p_access_last4:access.slice(-4),p_refresh_hash:hashToken(refresh)});
    if(error)return tokenError('temporarily_unavailable',503);
    // null: refused (unknown, used, expired or mismatched); the database keeps any revocation.
    if(typeof data!=='string')return tokenError('invalid_grant');
    return issued(access,refresh);
  }
  if(form.get('grant_type')==='refresh_token'){
    const presented=form.get('refresh_token')??'';
    if(!presented)return tokenError('invalid_request');
    const {data,error}=await db.rpc('oauth_rotate_refresh',{p_refresh_hash:hashToken(presented),p_client_id:clientId,p_resource:resource,
      p_access_hash:hashToken(access),p_access_last4:access.slice(-4),p_new_refresh_hash:hashToken(refresh),p_grace_seconds:REFRESH_GRACE_SECONDS});
    if(error)return tokenError('temporarily_unavailable',503);
    // null: refused (unknown, used, expired or mismatched); the database keeps any revocation.
    if(typeof data!=='string')return tokenError('invalid_grant');
    return issued(access,refresh);
  }
  return tokenError('unsupported_grant_type');
}
/** RFC 7009: always 200 for a well-formed request, whether or not the token existed. */
export async function revokeOAuthToken(form:URLSearchParams,db:SupabaseClient=createAdminClient()):Promise<TokenResult>{
  const token=form.get('token'),clientId=form.get('client_id');
  if(!token||!clientId)return tokenError('invalid_request');
  const {error}=await db.rpc('oauth_revoke',{p_hash:hashToken(token),p_client_id:clientId});
  if(error)return tokenError('temporarily_unavailable',503);
  return {status:200,body:{}};
}
