import {abortSignals} from '@/lib/cancellation';

// Public Auth settings are the switch; no parallel deployment flag is used.
export async function readAnonymousSetting(url:string|undefined,key:string|undefined,request:typeof fetch=fetch):Promise<boolean|null>{
 if(!url||!key)return null;
 try{
  const response=await request(url.replace(/\/$/,'')+'/auth/v1/settings',{headers:{apikey:key},cache:'no-store',signal:abortSignals.timeout(5000)});
  if(!response.ok)return null;
  const body=await response.json();
  return typeof body?.external?.anonymous_users==='boolean'?body.external.anonymous_users:null;
 }catch{return null;}
}
