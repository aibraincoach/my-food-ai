import {cookies} from 'next/headers';
import {validEmail} from './valid-email';

/** The email that last signed in on this browser, so the next visit starts at the password. Only the server reads it,
 * only the sign-in page is sent it, and signing out removes it. */
const NAME='mfa-last-email',PATH='/sign-in';
const options=(maxAge:number)=>({path:PATH,httpOnly:true,sameSite:'lax' as const,secure:process.env.NODE_ENV==='production',maxAge});
export async function rememberedEmail():Promise<string|null>{
 const email=(await cookies()).get(NAME)?.value??'';
 return validEmail(email)?email:null;
}
export async function rememberEmail(email:string):Promise<void>{if(validEmail(email))(await cookies()).set(NAME,email,options(180*24*60*60));}
export async function forgetEmail():Promise<void>{(await cookies()).set(NAME,'',options(0));}
