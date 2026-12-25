import {combineChunks,stringFromBase64URL} from '@supabase/ssr';

/** Who this browser is signed in as right now, read from the stored sign-in alone: no network and no refresh, so it also
 * answers offline with an expired session. It says whose photo this is; it never proves access, which the server checks. */
export async function storedSessionOwner(cookies=typeof document==='undefined'?'':document.cookie,address=process.env.NEXT_PUBLIC_SUPABASE_URL):Promise<string|null>{
 try{
  const jar=new Map(cookies.split('; ').map(pair=>{const at=pair.indexOf('=');return [pair.slice(0,at),decodeURIComponent(pair.slice(at+1))] as const;}));
  const stored=await combineChunks(`sb-${new URL(address!).hostname.split('.')[0]}-auth-token`,name=>jar.get(name));
  if(!stored)return null;
  const session=JSON.parse(stored.startsWith('base64-')?stringFromBase64URL(stored.slice(7)):stored) as {access_token?:string};
  const owner=(JSON.parse(stringFromBase64URL(session.access_token!.split('.')[1])) as {sub?:unknown}).sub;
  return typeof owner==='string'&&owner?owner:null;
 }catch{return null;}
}
