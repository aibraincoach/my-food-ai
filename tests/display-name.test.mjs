import test from 'node:test';import assert from 'node:assert/strict';
import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
import {parseDisplayName,storedDisplayName,saveMyDisplayName} from '../src/lib/social/display-name.ts';
import PersonIdentityModule from '../src/components/social/PersonIdentity.tsx';
// tsx can expose the TSX default through a CJS {default: component} wrapper
// in this non-ESM package. Resolve the real function; never replace its render.
const PersonIdentity=typeof PersonIdentityModule==='function'?PersonIdentityModule:PersonIdentityModule.default;
assert.equal(typeof PersonIdentity,'function','PersonIdentity must resolve to the actual default component');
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
test('profile and search identity renders both name and handle, escaping user text',()=>{
 for(const name of ['Ray Tan','田中太郎','<script>bad()</script>']){
  const html=renderToStaticMarkup(React.createElement(PersonIdentity,{handle:'ray',displayName:name,handlePrefix:'@'}));assert.ok(html.includes('@ray'));assert.ok(html.includes(name==='Ray Tan'?'Ray Tan':name==='田中太郎'?'田中太郎':'&lt;script&gt;'));assert.ok(!html.includes('<script>'));
 }
 const html=renderToStaticMarkup(React.createElement(PersonIdentity,{handle:'ray',displayName:null,handlePrefix:'@'}));assert.ok(html.includes('@ray'));assert.ok(!html.includes('data-i18n-stored="display-name"'));
});

test('C1 controls are invalid before RPC; database constraint rejection stays an invalid-name result',async()=>{
 let calls=0;const db={rpc:async()=>{calls++;return{error:{code:'23514'}};}};
 for(const input of ['A\u0085B','A\u009fB'])assert.deepEqual(await saveMyDisplayName(db,input),{ok:false,reason:'invalid'});
 assert.equal(calls,0);assert.deepEqual(await saveMyDisplayName(db,'Valid name'),{ok:false,reason:'invalid'});assert.equal(calls,1);
});

for(const name of ['Ray Tan','田中 太郎'])test(`profile heading preserves a spoken separator before handle: ${name}`,()=>{
 const html=renderToStaticMarkup(React.createElement('h1',null,React.createElement(PersonIdentity,{handle:'ray',displayName:name,handlePrefix:'@'})));
 const headingText=html.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').trim();assert.equal(headingText,name+' @ray');
});

for(const handle of ['sample_reader','@sample_reader'])for(const displayName of [null,'田中 太郎'])test(`search identity preserves raw stored handle: ${handle}, name ${displayName?'shown':'absent'}`,()=>{
 const html=renderToStaticMarkup(React.createElement(PersonIdentity,{handle,displayName}));
 const handleText=html.match(/<span[^>]*data-i18n-stored="handle"[^>]*>([^<]*)<\/span>/)?.[1];
 assert.equal(handleText,handle,'no prefix, normalization or stripping of the stored handle');
 assert.equal(html.includes('data-i18n-stored="display-name"'),displayName!==null);
 if(displayName)assert.ok(html.includes(displayName));
});
test('profile decoration stays explicit while search defaults to the raw handle',()=>{
 for(const handle of ['sample_reader','@sample_reader']){
  const html=renderToStaticMarkup(React.createElement(PersonIdentity,{handle,displayName:'Ray Tan',handlePrefix:'@'}));
  assert.equal(html.replace(/<[^>]*>/g,'').trim(),'Ray Tan @'+handle,'preserve inherited profile-only presentation');
 }
});
