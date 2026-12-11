import 'server-only';
import {cookies} from 'next/headers';
import {abortSignals} from '@/lib/cancellation';
import {captureAttribution} from './attribution-server';
import {SHARE_ATTRIBUTION_COOKIE,attributionCookieOptions} from './attribution';
/** Verified Auth success supplies the viewer, never form/query input. Optional
 * attribution cannot turn a successful sign-in/signup into an account failure. */
export async function captureAuthAttribution(viewer:string):Promise<void>{
 const budget=abortSignals.scope([],2000);
 try{const jar=await cookies(),hash=jar.get(SHARE_ATTRIBUTION_COOKIE)?.value;if(!hash)return;
  const result=await captureAttribution(viewer,hash,budget.signal);
  if(result!=='pending')jar.set(SHARE_ATTRIBUTION_COOKIE,'',{...attributionCookieOptions,maxAge:0});
 }catch{/* Keep the cookie on transport/write failure; never log credentials. */}
 finally{budget.dispose();}
}
