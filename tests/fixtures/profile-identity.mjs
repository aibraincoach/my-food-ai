import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as names from '../../src/lib/social/display-name.ts';
import * as editor from '../../src/lib/profile/display-name-editor.ts';
import * as handles from '../../src/lib/auth/handle.ts';
const source=ts.transpileModule(fs.readFileSync(new URL('../../src/components/ProfileIdentity.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
export const jsx=(type,props,key)=>({type,props,key});
export function nodes(node,all=[]){if(Array.isArray(node)){for(const child of node)nodes(child,all);}else if(node&&typeof node==='object'&&node.props){all.push(node);if(node.type!=='sheet'||node.props.open)nodes(node.props.children,all);}return all;}
export function text(node){if(Array.isArray(node))return node.map(text).join('');if(node?.props)return text(node.props.children);return typeof node==='string'||typeof node==='number'?String(node):'';}
// The actual ProfileIdentity component, rendered without React: state hooks
// re-run until settled, fetch is scripted, and the real messages translate.
export function fixture({initialName=null,initialHandle='RT',guest=false,locale='en',respond=async body=>({ok:true,json:async()=>body}),respondHandle=async body=>({ok:true,json:async()=>body})}={}){
 const states=[],exports={},calls=[],events=[],refreshedIdentity=[];let index=0,tree,refreshes=0,dirty=false,initialMediaId='media';
 const messages=JSON.parse(fs.readFileSync(new URL('../../messages/'+locale+'.json',import.meta.url),'utf8'));
 vm.runInNewContext(source,{exports,fetch:async(url,init)=>{calls.push({url,init});return url==='/api/profile/handle'?respondHandle(JSON.parse(init.body)):respond(JSON.parse(init.body));},window:{dispatchEvent:event=>events.push(event)},CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}},require(name){
  if(name==='react')return{useState:initial=>{const i=index++;if(!(i in states))states[i]=initial;return[states[i],next=>{const value=typeof next==='function'?next(states[i]):next;if(!Object.is(value,states[i])){states[i]=value;dirty=true;}}];},useSyncExternalStore:(_subscribe,snapshot)=>snapshot()};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next/navigation')return{useRouter:()=>({refresh(){refreshes++;}})};
  if(name==='next-intl')return{useTranslations:namespace=>createTranslator({locale,messages,namespace})};
  if(name==='@/lib/social/display-name')return names;
  if(name==='@/lib/profile/display-name-editor')return editor;
  if(name==='@/components/MealShare')return{ProfileShare:'profile-share'};
  if(name==='@/components/ui/profileAction')return{profileActionClass:'profile-action'};
  if(name==='@/components/Avatar')return{default:'avatar'};
  if(name==='@/components/ProfileAvatarControl')return{default:'avatar-control'};
  if(name==='@/components/ui/Button')return{Button:'button'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  if(name==='@/components/ui/Sheet')return{Sheet:'sheet'};
  if(name==='@/components/UndoToast')return{default:'toast'};
  if(name==='@/components/PostHandle')return{refreshProfileIdentity:()=>refreshedIdentity.push(true)};
  if(name==='@/lib/auth/handle')return handles;
  throw Error('Unexpected dependency '+name);
 }});
 const render=()=>{let passes=0;do{dirty=false;index=0;tree=exports.default({userId:'owner',handle:initialHandle,handleHelp:'HELP:'+locale,guest,initialName,initialMediaId,children:jsx('counts',{children:'12 Meals'})});assert.ok(++passes<10,'Guarded prop reconciliation must settle');}while(dirty);return tree;};
 const find=predicate=>nodes(render()).find(predicate);render();
 return{calls,render,find,events,refreshedIdentity,server(values){if('handle'in values)initialHandle=values.handle;if('name'in values)initialName=values.name;if('mediaId'in values)initialMediaId=values.mediaId;render();},text:()=>text(render()),refreshes:()=>refreshes,open(){find(n=>n.type==='button'&&text(n)===(locale==='ja'?'プロフィールを編集':'Edit profile')).props.onClick();render();},input:()=>find(n=>n.type==='input'&&n.props.id==='profile-name'),type(value){find(n=>n.type==='input'&&n.props.id==='profile-name').props.onChange({target:{value}});render();},handleInput:()=>find(n=>n.type==='input'&&n.props.id==='profile-handle'),typeHandle(value){find(n=>n.type==='input'&&n.props.id==='profile-handle').props.onChange({target:{value}});render();},submit(){find(n=>n.type==='form').props.onSubmit({preventDefault(){}});render();}};
}
