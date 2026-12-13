/** OAuth clients are identified by a Client ID Metadata Document (CIMD, MCP
 * authorization 2025-11-25 and later): client_id is an HTTPS URL we fetch.
 * Only ChatGPT's documents are accepted (the PM's ruling is about ChatGPT), which
 * also keeps the server from fetching arbitrary URLs. */
/** The only client we accept is ChatGPT; its name for pages drawn before its document is read. */
export const CHATGPT_NAME='ChatGPT';
export const CHATGPT_HOME='https://chatgpt.com/';
/** Drawn marks (Round 51 board): the client badge, can, cannot. Not words. */
export const OAUTH_MARKS={badge:'GPT',can:'✓',cannot:'×',done:'✓',cancelled:'–',invalid:'!',pending:'…'} as const;
export type OAuthClient={clientId:string;clientName:string;redirectUris:string[]};
const CLIENT_ID=/^https:\/\/chatgpt\.com\/oauth\/(?:[A-Za-z0-9_-]{1,128}\/)?client\.json$/;
const MAX_BYTES=32_768;
export class OAuthClientError extends Error {}
// A short cache: authorize and the decision need not each reach chatgpt.com.
const CACHE_MS=5*60_000,cache=new Map<string,{at:number;client:OAuthClient}>();
export async function fetchOAuthClient(clientId:unknown,fetcher:typeof fetch=fetch,now=Date.now()):Promise<OAuthClient>{
  if(typeof clientId!=='string'||!CLIENT_ID.test(clientId))throw new OAuthClientError('Unknown client');
  const hit=fetcher===fetch?cache.get(clientId):undefined;
  if(hit&&now-hit.at<CACHE_MS)return hit.client;
  const client=await readOAuthClient(clientId,fetcher);
  if(fetcher===fetch)cache.set(clientId,{at:now,client});
  return client;
}
async function readOAuthClient(clientId:string,fetcher:typeof fetch):Promise<OAuthClient>{
  let response:Response;
  try{response=await fetcher(clientId,{redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(5_000)});}
  catch{throw new OAuthClientError('Client metadata unavailable');}
  if(!response.ok)throw new OAuthClientError('Client metadata unavailable');
  if(Number(response.headers.get('content-length')??0)>MAX_BYTES)throw new OAuthClientError('Client metadata too large');
  const text=await response.text();
  if(text.length>MAX_BYTES)throw new OAuthClientError('Client metadata too large');
  let document:unknown;try{document=JSON.parse(text);}catch{throw new OAuthClientError('Client metadata is not JSON');}
  const row=document as {client_id?:unknown;client_name?:unknown;redirect_uris?:unknown};
  if(!row||typeof row!=='object'||row.client_id!==clientId)throw new OAuthClientError('Client metadata does not name itself');
  const redirectUris=Array.isArray(row.redirect_uris)?row.redirect_uris.filter((uri):uri is string=>typeof uri==='string'&&uri.startsWith('https://')&&uri.length<=512):[];
  if(!redirectUris.length)throw new OAuthClientError('Client has no redirect URI');
  const name=typeof row.client_name==='string'?row.client_name.trim():'';
  return {clientId,clientName:[...(name||CHATGPT_NAME)].slice(0,40).join(''),redirectUris};
}
