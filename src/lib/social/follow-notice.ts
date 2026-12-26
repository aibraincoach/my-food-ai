import webpush from 'web-push';
import {createTranslator} from 'next-intl';
import type {SupabaseClient} from '@supabase/supabase-js';
import english from '../../../messages/en.json';
import japanese from '../../../messages/ja.json';
import type {Locale} from '../../i18n/locales';
import {onError,getMessageFallback} from '../../i18n/strict';
import {validSubscription} from '../push/send';

/** #2018: what a phone gets for a follow request. `for` is the person asked: the worker sends it along, so on a shared phone nobody else answers. */
export function followNoticePayload(handle:string,person:string,locale:Locale,back:string){
 const t=createTranslator({locale,messages:locale==='ja'?japanese.push:english.push,onError,getMessageFallback});
 return {kind:'follow-request' as const,handle,for:person,title:t('followTitle'),body:t('followBody',{handle}),
  // Only where following back happens at once: elsewhere the button would promise what it can't do.
  ...(back==='at_once'?{approveBack:t('followApproveBack')}:{}),approve:t('followApprove'),decline:t('followDecline')};
}

/** Tell everyone p_follower has just asked. The database picks them, once a day for each pair. A failure here never touches the request. */
export async function sendFollowNotices(admin:SupabaseClient,follower:string):Promise<void>{
 const publicKey=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,privateKey=process.env.VAPID_PRIVATE_KEY,subject=process.env.VAPID_SUBJECT;
 if(!publicKey||!privateKey||!subject)return;
 try{
  const {data,error}=await admin.rpc('claim_follow_notices',{p_follower:follower});
  if(error||!Array.isArray(data))return;
  for(const {person,handle,locale,back} of data as {person:string;handle:string;locale:string;back:string}[]){
   const {data:subscriptions}=await admin.from('push_subscriptions').select('id,endpoint,keys').eq('user_id',person);
   const payload=JSON.stringify(followNoticePayload(handle,person,locale==='ja'?'ja':'en',back));
   await Promise.all((subscriptions??[]).map(async subscription=>{
    if(!validSubscription(subscription))return;
    try{await webpush.sendNotification({endpoint:subscription.endpoint,keys:subscription.keys},payload,{vapidDetails:{subject,publicKey,privateKey},TTL:86400,timeout:10000});}
    catch(error){
     if(typeof error==='object'&&error!==null&&'statusCode' in error&&(error.statusCode===410||error.statusCode===404))await Promise.resolve(admin.from('push_subscriptions').delete().eq('id',subscription.id).eq('user_id',person)).catch(()=>{});
    }
   }));
  }
 }catch{/* Best effort; never log an address or a key. */}
}
