import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import webpush from 'web-push';
import {followNoticePayload,sendFollowNotices} from '../src/lib/social/follow-notice.ts';
const asked='20180000-0000-4000-8000-000000000001',asker='20180000-0000-4000-8000-000000000002';
const endpoint='https://fcm.googleapis.com/fcm/send/x',keys={p256dh:'p'.repeat(87),auth:'a'.repeat(22)};
function admin(rows,removed=[]){return {rpc:async(name,args)=>{assert.deepEqual([name,{...args}],['claim_follow_notices',{p_follower:asker}]);return rows;},from:()=>({
 select:()=>({eq:async(_,person)=>{assert.equal(person,asked);return {data:[{id:'s1',endpoint,keys},{id:'s2',endpoint:'https://evil.example/x',keys}],error:null};}}),
 delete:()=>({eq:(_,id)=>({eq:async()=>{removed.push(id);}})})})};}
test('the notice says who asks, in the asked person\'s language, holds no meal, and promises a follow back only where it happens at once',()=>{
 const en=followNoticePayload('mika',asked,'en','at_once'),ja=followNoticePayload('mika',asked,'ja','at_once');
 for(const notice of [en,ja]){assert.deepEqual(Object.keys(notice).sort(),['approve','approveBack','body','decline','for','handle','kind','title']);assert.match(notice.body,/@mika/);}
 for(const key of ['title','body','approve','approveBack','decline'])assert.notEqual(en[key],ja[key]);
 for(const back of ['request','already'])assert.equal('approveBack' in followNoticePayload('mika',asked,'en',back),false);
});
test('sent once to each real phone of the person asked; a dead phone is forgotten; a failure stays quiet',async()=>{
 const before={...process.env},send=webpush.sendNotification,sent=[],removed=[];
 Object.assign(process.env,{NEXT_PUBLIC_VAPID_PUBLIC_KEY:'k',VAPID_PRIVATE_KEY:'k',VAPID_SUBJECT:'mailto:x@example.invalid'});
 try{
  webpush.sendNotification=async(to,body)=>{sent.push([to.endpoint,JSON.parse(body)]);};
  await sendFollowNotices(admin({data:[{person:asked,handle:'mika',locale:'ja',back:'at_once'}],error:null}),asker);
  assert.deepEqual(sent,[[endpoint,followNoticePayload('mika',asked,'ja','at_once')]]);
  webpush.sendNotification=async()=>{throw Object.assign(Error('gone'),{statusCode:410});};
  await sendFollowNotices(admin({data:[{person:asked,handle:'mika',locale:'en',back:'request'}],error:null},removed),asker);assert.deepEqual(removed,['s1']);
  await sendFollowNotices(admin({data:null,error:{message:'down'}}),asker);await sendFollowNotices({rpc:async()=>{throw Error('down');}},asker);
 }finally{webpush.sendNotification=send;for(const key of ['NEXT_PUBLIC_VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT'])if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key];}
});
function worker(ok=true,{result='approved',maxActions=2}={}){
 const on={},shown=[],calls=[],opened=[];
 const self={Notification:{maxActions},addEventListener:(type,run)=>{on[type]=run;},location:{origin:'https://app.example'},navigator:{language:'en'},registration:{showNotification:async(...args)=>{shown.push(args);}},clients:{matchAll:async()=>[],openWindow:async url=>{opened.push(url);}}};
 vm.runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),{self,importScripts:()=>{},caches:{},URL,URLSearchParams,Request,Response,Headers,console,setTimeout,clearTimeout,fetch:async(url,init)=>{calls.push([url,init]);if(ok===null)throw Error('offline');return {ok,json:async()=>({result})};}});
 const fire=async(type,event)=>{let done;on[type]({...event,waitUntil:promise=>{done=promise;}});await done;};
 return {shown,calls,opened,push:payload=>fire('push',{data:{json:()=>payload}}),tap:action=>fire('notificationclick',{action,notification:{close(){},data:shown[0][1].data}})};
}
const shown=w=>Array.from(w.shown[0][1].actions,a=>a.action),notice=back=>followNoticePayload('mika',asked,'en',back);
test('the buttons fit the phone and the case; each answers as the person asked, and a plain tap opens Home',async()=>{
 for(const [back,maxActions,want] of [['at_once',3,['approve-back','approve','decline']],['at_once',2,['approve-back','decline']],['request',3,['approve','decline']],['already',2,['approve','decline']]]){
  const w=worker(true,{maxActions});await w.push(notice(back));assert.deepEqual(shown(w),want);
 }
 for(const [tap,body] of [['approve',{action:'approve',follow_back:null}],['approve-back',{action:'approve',follow_back:'at_once'}],['decline',{action:'decline'}]]){
  const w=worker();await w.push(notice('at_once'));await w.tap(tap);assert.equal(w.calls.length,1);assert.equal(w.calls[0][0],'/api/social/follow');assert.deepEqual(JSON.parse(w.calls[0][1].body),{...body,handle:'mika'});
  assert.equal(new Headers(w.calls[0][1].headers).get('x-signed-in-as'),asked);assert.deepEqual(w.opened,[]);
 }
 const w=worker();await w.push(notice('at_once'));await w.tap('');assert.equal(w.calls.length,0);assert.deepEqual(w.opened,['https://app.example/?asked=mika&for='+asked]);
});
test('refused, offline, withdrawn or changed: the app opens instead of looking done',async()=>{
 for(const w of [worker(false),worker(null),worker(true,{result:'gone'}),worker(true,{result:'not_waiting'})]){await w.push(notice('at_once'));await w.tap('approve-back');assert.deepEqual(w.opened,['https://app.example/?asked=mika&for='+asked]);}
 const w=worker(true,{result:'approved_but_changed'});await w.push(notice('at_once'));await w.tap('approve-back');assert.deepEqual(w.opened,['https://app.example/notifications']);
});
