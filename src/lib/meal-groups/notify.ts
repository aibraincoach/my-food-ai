import webpush from 'web-push';
import type {SupabaseClient} from '@supabase/supabase-js';
import {sendDueGroupNotifications,type DueGroupNotification} from './suggest';

// #1810 Part 2: one notification per sitting, 30 minutes after its last photo,
// only when the question is unanswered and the person switched notifications on.
// The payload names no food; tapping it opens the question.

export function groupQuestionPayload(notice:Pick<DueGroupNotification,'anchorPostId'|'postIds'>,locale:'en'|'ja'='en'){
 const count=notice.postIds.length;
 const text=locale==='ja'?`同じ場所で撮った写真が${count}枚あります。1つの食事にまとめますか？`:`${count} photos at the same place. Make them one meal?`;
 return {kind:'meal-group-question' as const,anchorPostId:notice.anchorPostId,count,title:text,body:''};
}

export async function sendGroupQuestionPush(admin:SupabaseClient,notice:DueGroupNotification):Promise<void>{
 const publicKey=process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,privateKey=process.env.VAPID_PRIVATE_KEY,subject=process.env.VAPID_SUBJECT;
 if(!publicKey||!privateKey||!subject)return;
 const{data:profile}=await admin.from('profiles').select('author_locale').eq('id',notice.userId).maybeSingle();
 const locale=(profile as {author_locale?:string}|null)?.author_locale==='ja'?'ja':'en';
 const{data:subscriptions,error}=await admin.from('push_subscriptions').select('id,endpoint,keys').eq('user_id',notice.userId);
 if(error||!subscriptions?.length)return;
 const payload=JSON.stringify(groupQuestionPayload(notice,locale));
 await Promise.all(subscriptions.map(async(subscription)=>{
  try{await webpush.sendNotification({endpoint:subscription.endpoint,keys:subscription.keys},payload,{vapidDetails:{subject,publicKey,privateKey},TTL:3600,timeout:10000});}
  catch(error){if(typeof error==='object'&&error!==null&&'statusCode'in error&&(error.statusCode===410||error.statusCode===404))await admin.from('push_subscriptions').delete().eq('id',subscription.id).eq('user_id',notice.userId);}
 }));
}

export async function deliverDueGroupNotifications(admin:SupabaseClient):Promise<number>{
 return sendDueGroupNotifications(admin,notice=>sendGroupQuestionPush(admin,notice));
}
