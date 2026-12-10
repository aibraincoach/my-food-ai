import test from 'node:test';import assert from 'node:assert/strict';
import {parseDisplayName,storedDisplayName,saveMyDisplayName} from '../src/lib/social/display-name.ts';
test('optional display names trim, clear and count Unicode characters without transliteration',()=>{
 for(const [input,wanted] of [['  Ray Tan  ','Ray Tan'],['　田中 太郎　','田中 太郎'],['\u00a0\u3000Ray Tan\u3000\ufeff','Ray Tan'],['\t\n ',null],[null,null],['🍚'.repeat(80),'🍚'.repeat(80)]])assert.deepEqual(parseDisplayName(input),{ok:true,value:wanted});
 for(const bad of [undefined,42,{},'a'.repeat(81),'太'.repeat(81),'one\nline','name\0','x\u0080y','x\u0085y','x\u009fy'])assert.deepEqual(parseDisplayName(bad),{ok:false});
 assert.equal(storedDisplayName(undefined),false);assert.equal(storedDisplayName(' x '),false);assert.equal(storedDisplayName(null),true);
});
test('save uses only the session-owned RPC, checks the persisted response, and clears explicitly',async()=>{
 const calls=[],db={rpc:async(name,args)=>{calls.push({name,args});return{data:{display_name:args.p_name},error:null}}};
 for(const [input,wanted]of[[' Ray Tan ','Ray Tan'],['田中太郎','田中太郎'],['',null]])assert.deepEqual(await saveMyDisplayName(db,input),{ok:true,displayName:wanted});
 assert.deepEqual(calls,[{name:'set_my_display_name',args:{p_name:'Ray Tan'}},{name:'set_my_display_name',args:{p_name:'田中太郎'}},{name:'set_my_display_name',args:{p_name:null}}]);
 assert.equal((await saveMyDisplayName(db,'a'.repeat(81))).reason,'invalid');assert.equal(calls.length,3);
 for(const data of [null,{}, {display_name:'other'}])assert.deepEqual(await saveMyDisplayName({rpc:async()=>({data,error:null})},'Ray'),{ok:false,reason:'unavailable'});
 for(const [code,reason]of[['23514','invalid'],['P0002','missing'],['42501','forbidden'],['42883','unavailable']])assert.equal((await saveMyDisplayName({rpc:async()=>({error:{code}})},'Ray')).reason,reason);
});
test('C1 controls are invalid before RPC; database constraint rejection stays an invalid-name result',async()=>{
 let calls=0;const db={rpc:async()=>{calls++;return{error:{code:'23514'}};}};
 for(const input of ['A\u0085B','A\u009fB'])assert.deepEqual(await saveMyDisplayName(db,input),{ok:false,reason:'invalid'});
 assert.equal(calls,0);assert.deepEqual(await saveMyDisplayName(db,'Valid name'),{ok:false,reason:'invalid'});assert.equal(calls,1);
});
