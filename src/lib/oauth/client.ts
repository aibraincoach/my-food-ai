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
/** transient: the fetch failed or chatgpt.com answered 5xx/429, so the
 * document may be fine a moment later. Anything else is definitive. */
export class OAuthClientError extends Error {
  constructor(message:string,readonly transient=false){super(message);}
}
// A short cache: authorize and the decision need not each reach chatgpt.com.
// A definitive failure is remembered for a minute, so a stream of requests
// naming a missing client can't turn each one into a fetch. A transient one is
// remembered for seconds: one chatgpt.com blip must not refuse every authorize
// for a minute. Documents that loaded and failures live in separate bounded
// maps, so a stream of made-up ids can't push the real client out.
const CACHE_MS=5*60_000,FAILURE_MS=60_000,TRANSIENT_MS=5_000;
/** Over the cap, a last good document is served for at most a day, so a long
 * flood can't keep a redirect URI ChatGPT has since removed (reviewer 12272917). */
const LAST_GOOD_MS=24*60*60_000;
/** Outbound client-document fetches per instance per rolling minute. ChatGPT
 * uses one stable document per connector, so real traffic is a few fetches an
 * hour; 30 lets a burst of real people through while a flood of made-up client
 * ids (each a cache miss) cannot become a flood of requests to chatgpt.com.
 * Cache hits don't count. Over the cap, a client that loaded before is served
 * from its last good document, up to a day old; anything else is a transient
 * refusal, not cached. */
export const MAX_CLIENT_FETCHES_PER_MINUTE=30;
type Entry={at:number;client?:OAuthClient;error?:OAuthClientError};
function bounded<V>(max:number){
  const map=new Map<string,V>();
  return {map,put(key:string,value:V){map.delete(key);map.set(key,value);while(map.size>max)map.delete(map.keys().next().value!);}};
}
export function createClientCache({max=256,fetchesPerMinute=MAX_CLIENT_FETCHES_PER_MINUTE}:{max?:number;fetchesPerMinute?:number}={}){
  const good=bounded<{at:number;client:OAuthClient}>(max),bad=bounded<{at:number;error:OAuthClientError}>(max);
  let fetches:number[]=[];
  return {
    /** Spends one fetch from this minute's budget, or false when it's used up. */
    allowFetch(now:number){fetches=fetches.filter(at=>now-at<60_000);if(fetches.length>=fetchesPerMinute)return false;fetches.push(now);return true;},
    get(clientId:string,now:number):Entry|undefined{
      const ok=good.map.get(clientId);if(ok&&now-ok.at<CACHE_MS)return ok;
      const failed=bad.map.get(clientId);return failed&&now-failed.at<(failed.error.transient?TRANSIENT_MS:FAILURE_MS)?failed:undefined;
    },
    /** The last document that loaded, however old: served only over the cap. */
    lastGood(clientId:string,now:number){const ok=good.map.get(clientId);return ok&&now-ok.at<LAST_GOOD_MS?ok.client:undefined;},
    set(clientId:string,entry:Entry){if(entry.client){bad.map.delete(clientId);good.put(clientId,{at:entry.at,client:entry.client});}else if(entry.error)bad.put(clientId,{at:entry.at,error:entry.error});},
    size:()=>good.map.size+bad.map.size,
  };
}
export type ClientCache=ReturnType<typeof createClientCache>;
const sharedCache=createClientCache();
/** Tests that inject a fetcher get no cache unless they pass one. */
export async function fetchOAuthClient(clientId:unknown,fetcher:typeof fetch=fetch,now=Date.now(),cache:ClientCache|null=fetcher===fetch?sharedCache:null):Promise<OAuthClient>{
  if(typeof clientId!=='string'||!CLIENT_ID.test(clientId))throw new OAuthClientError('Unknown client');
  const hit=cache?.get(clientId,now);
  if(hit?.client)return hit.client;
  if(hit?.error)throw hit.error;
  if(cache&&!cache.allowFetch(now)){const last=cache.lastGood(clientId,now);if(last)return last;throw new OAuthClientError('Client metadata unavailable',true);}
  try{
    const client=await readOAuthClient(clientId,fetcher);
    cache?.set(clientId,{at:now,client});
    return client;
  }catch(error){
    if(error instanceof OAuthClientError)cache?.set(clientId,{at:now,error});
    throw error;
  }
}
/** Reads at most MAX_BYTES, even from a chunked body with no content-length. */
async function readCapped(response:Response):Promise<string>{
  if(!response.body)return '';
  const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>MAX_BYTES)throw new OAuthClientError('Client metadata too large');
      chunks.push(value);
    }
  }catch(error){
    await reader.cancel().catch(()=>{});
    if(error instanceof OAuthClientError)throw error;
    throw new OAuthClientError('Client metadata unavailable',true);
  }
  const all=new Uint8Array(size);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength;}
  return new TextDecoder().decode(all);
}
async function readOAuthClient(clientId:string,fetcher:typeof fetch):Promise<OAuthClient>{
  let response:Response;
  try{response=await fetcher(clientId,{redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(5_000)});}
  catch{throw new OAuthClientError('Client metadata unavailable',true);}
  if(!response.ok)throw new OAuthClientError('Client metadata unavailable',response.status>=500||response.status===429);
  if(Number(response.headers.get('content-length')??0)>MAX_BYTES)throw new OAuthClientError('Client metadata too large');
  const text=await readCapped(response);
  let document:unknown;try{document=JSON.parse(text);}catch{throw new OAuthClientError('Client metadata is not JSON');}
  const row=document as {client_id?:unknown;client_name?:unknown;redirect_uris?:unknown};
  if(!row||typeof row!=='object'||row.client_id!==clientId)throw new OAuthClientError('Client metadata does not name itself');
  const redirectUris=Array.isArray(row.redirect_uris)?row.redirect_uris.filter((uri):uri is string=>typeof uri==='string'&&uri.startsWith('https://')&&uri.length<=512):[];
  if(!redirectUris.length)throw new OAuthClientError('Client has no redirect URI');
  const name=typeof row.client_name==='string'?row.client_name.trim():'';
  return {clientId,clientName:[...(name||CHATGPT_NAME)].slice(0,40).join(''),redirectUris};
}
