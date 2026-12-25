import {stringFromBase64URL} from '@supabase/ssr';

/** Who this browser is signed in as at this instant, read from the stored sign-in alone: no waiting, no network and no
 * refresh, so it also answers offline with an expired session. It says whose photo this is; it never proves access,
 * which the server checks. */
export function storedSessionOwner(cookies=typeof document==='undefined'?'':document.cookie,address=process.env.NEXT_PUBLIC_SUPABASE_URL):string|null{
 try{
  const jar=new Map<string,string>();
  for(const pair of cookies.split(';')){const at=pair.indexOf('='),name=pair.slice(0,at).trim();if(at>0&&!jar.has(name))jar.set(name,pair.slice(at+1));}
  const key=`sb-${new URL(address!).hostname.split('.')[0]}-auth-token`;
  let stored=jar.get(key)??'';
  if(!stored)for(let part=0;jar.has(`${key}.${part}`);part++)stored+=jar.get(`${key}.${part}`);
  if(!stored)return null;
  // Only our own cookie is decoded: another one may hold a bare % and says nothing about who is signed in.
  stored=decodeURIComponent(stored);
  const session=JSON.parse(stored.startsWith('base64-')?stringFromBase64URL(stored.slice(7)):stored) as {access_token:string};
  const owner=(JSON.parse(stringFromBase64URL(session.access_token.split('.')[1])) as {sub?:unknown}).sub;
  return typeof owner==='string'&&owner?owner:null;
 }catch{return null;}
}
