import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestAfterPhoto,dayGroupSuggestion,dismissGroupSuggestion,answerGroupQuestion,saveMealGroupSettings,sendDueGroupNotifications,readSentGroupNotifications} from '../src/lib/meal-groups/suggest.ts';

const P1='11111111-1111-4111-8111-111111111111',P2='22222222-2222-4222-8222-222222222222',P3='33333333-3333-4333-8333-333333333333',G1='44444444-4444-4444-8444-444444444444';
function db(result){const calls=[];return{calls,rpc:async(name,args)=>{calls.push({name,args});return typeof result==='function'?result(name,args):result;}};}

test('suggestAfterPhoto returns structured suggest and join results and refuses malformed responses',async()=>{
 const suggest=db({data:{ok:true,action:'suggest',anchor_post_id:P1,post_ids:[P1,P2,P3],count:3},error:null});
 assert.deepEqual(await suggestAfterPhoto(suggest,P3,'Asia/Tokyo'),{ok:true,action:'suggest',anchorPostId:P1,postIds:[P1,P2,P3],count:3});
 assert.deepEqual(suggest.calls,[{name:'suggest_meal_group',args:{p_post_id:P3,p_time_zone:'Asia/Tokyo'}}]);
 const join=db({data:{ok:true,action:'join',group_id:G1,post_ids:[P1,P2,P3]},error:null});
 assert.deepEqual(await suggestAfterPhoto(join,P3),{ok:true,action:'join',groupId:G1,postIds:[P1,P2,P3],alreadyJoined:false});
 assert.deepEqual(await suggestAfterPhoto(db({data:{ok:true,action:'none'},error:null}),P1),{ok:true,action:'none'});
 // A suggestion needs 3+ photos anchored on its first post; malformed payloads are unavailable.
 assert.deepEqual(await suggestAfterPhoto(db({data:{ok:true,action:'suggest',anchor_post_id:P2,post_ids:[P1,P2,P3],count:3},error:null}),P3),{ok:false,reason:'unavailable'});
 assert.deepEqual(await suggestAfterPhoto(db({data:{ok:true,action:'suggest',anchor_post_id:P1,post_ids:[P1,P2],count:2},error:null}),P2),{ok:false,reason:'unavailable'});
 assert.deepEqual(await suggestAfterPhoto(db({data:null,error:{code:'22023'}}),P1),{ok:false,reason:'invalid'});
 assert.deepEqual(await suggestAfterPhoto(db({data:null,error:{code:'42501'}}),P1),{ok:false,reason:'not_found'});
 assert.deepEqual(await suggestAfterPhoto(db({data:null,error:{code:'XX000'}}),P1),{ok:false,reason:'unavailable'});
 assert.deepEqual(await suggestAfterPhoto(db({data:{ok:true,action:'none'},error:null}),'bad'),{ok:false,reason:'invalid'});
});

test('day suggestion, dismissal, answer and settings call their owner RPCs',async()=>{
 const day=db({data:{ok:true,action:'suggest',anchor_post_id:P1,post_ids:[P1,P2,P3],count:3},error:null});
 assert.deepEqual(await dayGroupSuggestion(day,'2026-11-22','Asia/Kuala_Lumpur'),{ok:true,action:'suggest',anchorPostId:P1,postIds:[P1,P2,P3],count:3});
 assert.deepEqual(await dayGroupSuggestion(day,'22-11-2026'),{ok:false,reason:'invalid'});
 const dismiss=db({data:{ok:true},error:null});
 assert.deepEqual(await dismissGroupSuggestion(dismiss,P1),{ok:true});
 assert.equal(dismiss.calls[0].name,'dismiss_meal_group_suggestion');
 const answer=db({data:true,error:null});
 assert.equal(await answerGroupQuestion(answer,P1),true);
 const settings=db({data:true,error:null});
 assert.deepEqual(await saveMealGroupSettings(settings,{suggestions:true,notify:false}),{ok:true});
 assert.deepEqual(settings.calls[0],{name:'set_meal_group_settings',args:{p_suggestions:true,p_notify:false}});
 assert.deepEqual(await saveMealGroupSettings(settings,{suggestions:'yes'}),{ok:false,reason:'invalid'});
});

test('due sitting notifications are sent once each through the injected sender',async()=>{
 const due={id:P1,user_id:P2,anchor_post_id:P3,post_ids:[P3,P1,P2],last_photo_at:'2026-12-20T10:00:00Z',due_at:'2026-12-20T10:30:00Z'};
 const calls=[];const sent=[];let claims=0;
 const admin={rpc:async(name,args)=>{calls.push({name,args});if(name==='claim_due_meal_group_notification'){claims++;return {data:claims===1?due:null,error:null};}if(name==='record_meal_group_push_result')return {data:true,error:null};return {data:null,error:null};}};
 const count=await sendDueGroupNotifications(admin,async notice=>{sent.push(notice);return 1;});
 assert.equal(count,1);
 assert.equal(sent.length,1);
 assert.equal(sent[0].anchorPostId,P3);
 assert.ok(calls.some(call=>call.name==='record_meal_group_push_result'));
 // A failed delivery leaves the row claimed for backoff (no release RPC).
 let failClaims=0;
 const failCalls=[];
 const failing={rpc:async(name,args)=>{failCalls.push({name,args});if(name==='claim_due_meal_group_notification'){failClaims++;return {data:failClaims===1?due:null,error:null};}if(name==='record_meal_group_push_result')return {data:true,error:null};return {data:null,error:null};}};
 assert.equal(await sendDueGroupNotifications(failing,async()=>{throw Error('push down');}),0);
 assert.ok(failCalls.some(call=>call.name==='record_meal_group_push_result'));
 let noopClaims=0;
 const noopCalls=[];
 const noop={rpc:async(name,args)=>{noopCalls.push({name,args});if(name==='claim_due_meal_group_notification'){noopClaims++;return {data:noopClaims===1?due:null,error:null};}if(name==='record_meal_group_push_result')return {data:true,error:null};return {data:null,error:null};}};
 assert.equal(await sendDueGroupNotifications(noop,async()=>0),0);
 assert.equal(noopClaims,2,'failed delivery can claim the next due row after recording');
 assert.ok(noopCalls.some(c=>c.name==='record_meal_group_push_result'&&c.args?.p_delivered===0));
});

test('sent group notifications list only valid sent questions for the Notifications page',async()=>{
 const db=db2=>db2; const rows=[{id:P1,anchor_post_id:P3,post_ids:[P3,P1,P2],count:3,sent_at:'2026-12-20T10:30:00Z'},{id:'bad',anchor_post_id:P3,post_ids:[P3,P1],count:2,sent_at:'2026-12-20T10:30:00Z'}];
 const ok={rpc:async name=>{assert.equal(name,'read_meal_group_notifications');return{data:rows,error:null};}};
 assert.deepEqual(await readSentGroupNotifications(ok),[{id:P1,anchorPostId:P3,postIds:[P3,P1,P2],count:3,sentAt:'2026-12-20T10:30:00Z',pushOutcome:undefined}]);
 assert.deepEqual(await readSentGroupNotifications({rpc:async()=>({data:null,error:{message:'offline'}})}),[]);
});
