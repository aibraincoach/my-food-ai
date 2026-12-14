import {getTranslations} from 'next-intl/server';
import {CHATGPT_NAME} from '@/lib/oauth/client';
import {APPROVE_PATH} from '@/lib/oauth/pending';

/** Round 51: ChatGPT sent the person to sign in or join, and they come back to
 * approve. The one rule both auth pages use for their heading; null otherwise. */
export async function oauthAuthHeading(returnTo:string|null,page:'signIn'|'join'):Promise<{title:string;description:string}|null>{
  if(returnTo!==APPROVE_PATH)return null;
  const t=await getTranslations('oauth');
  return {title:t(page==='signIn'?'signInTitle':'guestTitle',{client:CHATGPT_NAME}),description:t(page==='signIn'?'signInBack':'joinBack')};
}
