import webpush from 'web-push';
import {createTranslator} from 'next-intl';
import type {SupabaseClient} from '@supabase/supabase-js';
import english from '../../../messages/en.json';
import japanese from '../../../messages/ja.json';
import type {Locale} from '../../i18n/locales';
import {onError,getMessageFallback} from '../../i18n/strict';
import {validSubscription} from '../push/send';
import {sendDueGroupNotifications,type DueGroupNotification} from './suggest';

// #1810 Part 2: one notification per sitting, 30 minutes after its last photo,
// only when the question is unanswered and the person switched notifications on.
// The payload names no food; tapping it opens the question.

export function groupQuestionPayload(notice:Pick<DueGroupNotification,'anchorPostId'|'postIds'>,locale:Locale){
 const messages=locale==='ja'?japanese.social:english.social;
 const t=createTranslator({locale,messages,onError,getMessageFallback});
 const count=notice.postIds.length;
 return {kind:'meal-group-question' as const,anchorPostId:notice.anchorPostId,count,title:t('groupQuestion',{count}),body:''};
}

export async function sendGroupQuestionPush(admin:SupabaseClient,notice:DueGroupNotification):Promise<number>{
 const publicKey=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,privateKey=process.env.VAPID_PRIVATE_KEY,subject=process.env.VAPID_SUBJECT;
 if(!publicKey||!privateKey||!subject){console.error('meal group push skipped: missing vapid configuration');return -1;}
 // Author locale lives on the post (profiles has no author_locale column).
 const{data:post,error:localeError}=await admin.from('posts').select('author_locale').eq('id',notice.anchorPostId).maybeSingle();
 if(localeError)console.error('Group question locale could not be read.');
 const locale:Locale=(post as {author_locale?:string}|null)?.author_locale==='ja'?'ja':'en';
 const{data:stored,error}=await admin.from('push_subscriptions').select('id,endpoint,keys').eq('user_id',notice.userId);
 if(error){console.error('meal group push subscriptions read failed');return 0;}
 const subscriptions=(stored??[]).filter(validSubscription);
 if(!subscriptions.length)return -1;
 const payload=JSON.stringify(groupQuestionPayload(notice,locale));
 let delivered=0;
 await Promise.all(subscriptions.map(async(subscription)=>{
  try{
   await webpush.sendNotification({endpoint:subscription.endpoint,keys:subscription.keys},payload,{vapidDetails:{subject,publicKey,privateKey},TTL:3600,timeout:10000});
   delivered++;
  }catch(err){
   if(typeof err==='object'&&err!==null&&'statusCode'in err){
    const code=(err as {statusCode:number}).statusCode;
    if(code===410||code===404)await admin.from('push_subscriptions').delete().eq('id',subscription.id).eq('user_id',notice.userId);
    else console.error('meal group push delivery failed',code);
   }else console.error('meal group push delivery failed');
  }
 }));
 return delivered;
}

export async function deliverDueGroupNotifications(admin:SupabaseClient):Promise<number>{
 return sendDueGroupNotifications(admin,notice=>sendGroupQuestionPush(admin,notice));
}
