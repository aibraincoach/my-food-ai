import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as names from '../src/lib/social/display-name.ts';
import * as editor from '../src/lib/profile/display-name-editor.ts';
const source=ts.transpileModule(fs.readFileSync(new URL('../src/components/ProfileIdentity.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const jsx=(type,props,key)=>({type,props,key});
function nodes(node,all=[]){if(Array.isArray(node)){for(const child of node)nodes(child,all);}else if(node&&typeof node==='object'&&node.props){all.push(node);if(node.type!=='sheet'||node.props.open)nodes(node.props.children,all);}return all;}
function text(node){if(Array.isArray(node))return node.map(text).join('');if(node?.props)return text(node.props.children);return typeof node==='string'||typeof node==='number'?String(node):'';}
function fixture({initialName=null,locale='en',respond=async body=>({ok:true,json:async()=>body})}={}){
 const states=[],exports={},calls=[];let index=0,tree,refreshes=0,dirty=false,initialMediaId='media';
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 vm.runInNewContext(source,{exports,fetch:async(url,init)=>{calls.push({url,init});return respond(JSON.parse(init.body));},require(name){
  if(name==='react')return{useState:initial=>{const i=index++;if(!(i in states))states[i]=initial;return[states[i],next=>{const value=typeof next==='function'?next(states[i]):next;if(!Object.is(value,states[i])){states[i]=value;dirty=true;}}];},useSyncExternalStore:(_subscribe,snapshot)=>snapshot()};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next/navigation')return{useRouter:()=>({refresh(){refreshes++;}})};
  if(name==='next-intl')return{useTranslations:namespace=>createTranslator({locale,messages,namespace})};
  if(name==='@/lib/social/display-name')return names;
  if(name==='@/lib/profile/display-name-editor')return editor;
  if(name==='@/components/Avatar')return{default:'avatar'};
  if(name==='@/components/ProfileAvatarControl')return{default:'avatar-control'};
  if(name==='@/components/ui/Button')return{Button:'button'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  if(name==='@/components/ui/Sheet')return{Sheet:'sheet'};
  throw Error('Unexpected dependency '+name);
 }});
 const render=()=>{let passes=0;do{dirty=false;index=0;tree=exports.default({userId:'owner',handle:'RT',initialName,initialMediaId,children:jsx('counts',{children:'12 Meals'})});assert.ok(++passes<10,'Guarded prop reconciliation must settle');}while(dirty);return tree;};
 const find=predicate=>nodes(render()).find(predicate);render();
 return{calls,render,find,server(values){if('name'in values)initialName=values.name;if('mediaId'in values)initialMediaId=values.mediaId;render();},text:()=>text(render()),refreshes:()=>refreshes,open(){find(n=>n.type==='button'&&text(n)===(locale==='ja'?'プロフィールを編集':'Edit profile')).props.onClick();render();},input:()=>find(n=>n.type==='input'),type(value){find(n=>n.type==='input').props.onChange({target:{value}});render();},submit(){find(n=>n.type==='form').props.onSubmit({preventDefault(){}});render();}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
for(const locale of ['en','ja'])test(locale+' own named/unnamed profile and editor preserve fixed handle',()=>{
 const f=fixture({locale});assert.ok(f.text().includes('@RT'));assert.ok(f.text().includes(locale==='ja'?'名前を追加':'Add your name'));f.open();assert.equal(nodes(f.render()).filter(n=>n.type==='input').length,1);assert.equal(f.input().props.autoComplete,'name');assert.equal(f.find(n=>n.type==='avatar-control').props.variant,'editor');assert.ok(f.text().includes('0/50'));assert.ok(f.text().includes(locale==='ja'?'空にすると、ハンドル名だけが表示されます。':'Leave it empty to show only your handle.'));
 const named=fixture({locale,initialName:'田中 太郎'});assert.ok(named.text().includes('田中 太郎'));assert.ok(named.text().includes('@RT'));assert.ok(!named.text().includes(locale==='ja'?'名前を追加':'Add your name'));
});
test('editor stops at50 Unicode code points and does not truncate existing80-character names on open',()=>{
 const f=fixture();f.open();f.type('𠮷'.repeat(51));assert.equal(f.input().props.value,'𠮷'.repeat(50));assert.ok(f.text().includes('50/50'));
 const old=fixture({initialName:'A'.repeat(80)});old.open();assert.equal(old.input().props.value,'A'.repeat(80));assert.equal(old.find(n=>n.type==='button'&&n.props.type==='submit').props.disabled,true);old.type('A'.repeat(79));assert.equal(old.input().props.value,'A'.repeat(79));
});
test('actual editor saves only the name through existing owner-scoped API and clears back to handle/prompt',async()=>{
 const f=fixture();f.open();f.type('  Rajesh Taneja  ');f.submit();await settle();await settle();assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,'/api/profile/display-name');assert.equal(f.calls[0].init.method,'PATCH');assert.deepEqual(JSON.parse(f.calls[0].init.body),{display_name:'Rajesh Taneja'});assert.equal(f.refreshes(),1);assert.ok(f.text().includes('Rajesh Taneja'));assert.ok(!f.text().includes('Add your name'));
 f.open();f.type('');f.submit();await settle();await settle();assert.deepEqual(JSON.parse(f.calls[1].init.body),{display_name:null});assert.ok(f.text().includes('Add your name'));assert.ok(f.text().includes('@RT'));
});
test('failed or contradictory save retains unsaved draft and uses existing visible failure message',async()=>{
 for(const respond of [async()=>({ok:false,json:async()=>({})}),async()=>({ok:true,json:async()=>({display_name:'Someone else'})})]){
  const f=fixture({respond});f.open();f.type('New name');f.submit();await settle();await settle();assert.equal(f.input().props.value,'New name');assert.equal(f.refreshes(),0);assert.ok(f.find(n=>n.props.role==='alert'));assert.ok(f.text().includes('The change could not be saved. Try again.'));
 }
});
test('invalid control characters never reach save transport',()=>{const f=fixture();f.open();f.type('Bad\u0000name');f.submit();assert.equal(f.calls.length,0);assert.equal(f.find(n=>n.type==='button'&&n.props.type==='submit').props.disabled,true);});

for(const [locale,empty,normal,limit]of[
 ['en','Leave it empty to show only your handle.','Shown on your profile and in search. Your handle stays @RT.','50 characters at most.'],
 ['ja','空にすると、ハンドル名だけが表示されます。','プロフィールと検索に表示されます。ハンドル名 @RT は変わりません。','50文字までです。'],
])test(locale+' actual editor selects exact drawn empty, normal and at-limit helper states',()=>{
 const f=fixture({locale});f.open();assert.equal(text(f.find(n=>n.props.id==='profile-name-help')),empty);assert.ok(f.text().includes('0/50'));
 f.type('Ray');assert.equal(text(f.find(n=>n.props.id==='profile-name-help')),normal);assert.ok(f.text().includes('3/50'));
 f.type('A'.repeat(51));assert.equal(f.input().props.value.length,50);assert.equal(text(f.find(n=>n.props.id==='profile-name-help')),limit);assert.ok(f.text().includes('50/50'));
 f.type('');assert.equal(text(f.find(n=>n.props.id==='profile-name-help')),empty);assert.ok(f.text().includes('0/50'));
});

test('late saved-name server refresh preserves reopened50draft, editor and exact helper',async()=>{
 const f=fixture();f.open();f.type('Rajesh Taneja');f.submit();await settle();await settle();assert.equal(f.refreshes(),1);
 f.open();f.type('A'.repeat(51));assert.equal(f.input().props.value,'A'.repeat(50));
 f.server({name:'Rajesh Taneja'});
 assert.equal(f.find(n=>n.type==='sheet').props.open,true);assert.equal(f.input().props.value,'A'.repeat(50));assert.equal(text(f.find(n=>n.props.id==='profile-name-help')),'50 characters at most.');assert.ok(f.text().includes('50/50'));
});
test('unchanged old server snapshot cannot undo an optimistic save',async()=>{
 const f=fixture();f.open();f.type('Saved name');f.submit();await settle();await settle();f.server({name:null});assert.ok(f.text().includes('Saved name'));assert.equal(f.text().includes('Add your name'),false);
});
test('external name and avatar updates reconcile while open unsaved name remains local',()=>{
 const f=fixture({initialName:'Old name'});f.open();f.type('Unsaved draft');f.server({name:'External name',mediaId:'external-avatar'});assert.equal(f.input().props.value,'Unsaved draft');assert.equal(f.find(n=>n.type==='sheet').props.open,true);assert.equal(f.find(n=>n.type==='avatar').props.mediaId,'external-avatar');assert.equal(f.find(n=>n.type==='avatar-control').key,'external-avatar','Only photo-control identity resets; name editor remains open');assert.ok(f.text().includes('External name'));
 f.find(n=>n.type==='sheet').props.onClose();f.open();assert.equal(f.input().props.value,'External name');
});
test('closed editor receives new server name without keeping a stale next-open draft',()=>{
 const f=fixture({initialName:'Old name'});f.server({name:'Server name',mediaId:'new-avatar'});assert.ok(f.text().includes('Server name'));f.open();assert.equal(f.input().props.value,'Server name');assert.equal(f.find(n=>n.type==='avatar-control').props.initialMediaId,'new-avatar');
});
test('profile identity retains the account reset boundary while excluding editable name/avatar keys',()=>{
 const source=fs.readFileSync(new URL('../src/app/(tabs)/profile/page.tsx',import.meta.url),'utf8'),ast=ts.createSourceFile('page.tsx',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let key;
 const walk=node=>{if(ts.isJsxOpeningElement(node)&&node.tagName.getText(ast)==='ProfileIdentity')key=node.attributes.properties.find(p=>p.name?.getText(ast)==='key')?.initializer?.expression?.getText(ast);ts.forEachChild(node,walk);};walk(ast);assert.equal(key,'user.id');
});


test('full-height profile editor reserves device safe areas without changing zero-inset spacing',()=>{
 const f=fixture();f.open();const style=f.find(n=>n.type==='sheet').props.panelStyle;
 assert.deepEqual(JSON.parse(JSON.stringify(style)),{height:'100dvh',maxHeight:'100dvh',paddingTop:'env(safe-area-inset-top)',paddingBottom:'calc(32px + env(safe-area-inset-bottom))',borderRadius:0});
});
