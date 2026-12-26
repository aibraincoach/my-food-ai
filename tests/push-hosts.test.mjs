import assert from 'node:assert/strict';
import test from 'node:test';
import webpush from 'web-push';
import {validSubscription} from '../src/lib/push/send.ts';
import {sendGroupQuestionPush} from '../src/lib/meal-groups/notify.ts';

const keys={p256dh:'a'.repeat(87),auth:'b'.repeat(22)};
const accepted=(endpoint,own=keys)=>validSubscription({endpoint,keys:own});

test('#2036 Chromium builds outside the stable channel can sign up for notifications',()=>{
 assert.equal(accepted('https://jmt17.google.com/fcm/send/made-up-token'),true);
 assert.equal(accepted('https://fcm.googleapis.com/fcm/send/made-up-token'),true);
});

test('#2036 only the exact host, under the same rules as the first one',()=>{
 for(const endpoint of [
  'https://google.com/fcm/send/x','https://www.google.com/fcm/send/x','https://jmt18.google.com/fcm/send/x',
  'https://a.jmt17.google.com/fcm/send/x','https://ajmt17.google.com/fcm/send/x','https://jmt17.google.com.example.test/fcm/send/x',
  'https://jmt17-google.com/fcm/send/x','https://jmt17.google.com@example.test/fcm/send/x','https://example.test/jmt17.google.com',
  'http://jmt17.google.com/fcm/send/x','https://jmt17.google.com:8443/fcm/send/x','https://user:pass@jmt17.google.com/fcm/send/x',
  'https://jmt17.google.com/'+'x'.repeat(4096),
 ])assert.equal(accepted(endpoint),false,endpoint.slice(0,80));
 assert.equal(accepted('https://jmt17.google.com/fcm/send/x',{p256dh:'short',auth:keys.auth}),false);
 assert.equal(accepted('https://jmt17.google.com/fcm/send/x',{p256dh:keys.p256dh,auth:'short'}),false);
});

test('the question about one meal goes only to addresses the app accepts, like every other notification',async()=>{
 const names=['NEXT_PUBLIC_VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'],before=names.map(name=>process.env[name]),send=webpush.sendNotification,sent=[];
 const good='https://jmt17.google.com/fcm/send/x',admin=endpoints=>({from:table=>({select:()=>({eq:()=>table==='posts'?{maybeSingle:async()=>({data:{author_locale:'en'},error:null})}:Promise.resolve({data:endpoints.map((endpoint,id)=>({id,endpoint,keys})),error:null})})})});
 const notice={userId:'00000000-0000-4000-8000-000000000001',anchorPostId:'00000000-0000-4000-8000-000000000002',postIds:['a','b','c']};
 for(const name of names)process.env[name]='made-up';webpush.sendNotification=async to=>{sent.push(to.endpoint);};
 try{
  assert.equal(await sendGroupQuestionPush(admin(['https://example.test/x',good]),notice),1);assert.deepEqual(sent,[good]);
  assert.equal(await sendGroupQuestionPush(admin(['https://example.test/x']),notice),-1);assert.deepEqual(sent,[good]);
 }finally{webpush.sendNotification=send;names.forEach((name,i)=>{if(before[i]===undefined)delete process.env[name];else process.env[name]=before[i];});}
});
