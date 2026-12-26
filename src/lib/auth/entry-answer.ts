import {cookies} from 'next/headers';
import type {EntryState} from './entry-steps';
import {authError} from './error-codes';

/** The answer to a form that was sent before the page's scripts loaded. Next can't put it into a prerendered page's reply, so it
 * waits in a short-lived cookie that only the server reads, and the browser is sent back to the page. A password is never in it. Middleware
 * takes it away as the next page is served, and signing in or out does too, so the next person at this browser never meets the email. */
const NAME='mfa-entry-answer';
const options=(maxAge:number)=>({path:'/',httpOnly:true,sameSite:'lax' as const,secure:process.env.NODE_ENV==='production',maxAge});
export async function keepEntryAnswer({step,next,email,error}:EntryState):Promise<void>{(await cookies()).set(NAME,JSON.stringify({step,next,email:email.slice(0,320),error}),options(300));}
/** Written only when there is one: a cookie written by an action makes Next draw the whole page again. */
export async function clearEntryAnswer():Promise<void>{const jar=await cookies();if(jar.get(NAME))jar.set(NAME,'',options(0));}
export async function keptEntryAnswer():Promise<EntryState|null>{
 try{
  const {step,next,email,error}=JSON.parse((await cookies()).get(NAME)?.value??'null')??{};
  if(!['email','password','create'].includes(step)||!['password','create'].includes(next)||typeof email!=='string')return null;
  return {step,next,email,error:authError(error)??null};
 }catch{return null;}
}
