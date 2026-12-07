import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {socialSearchQuery} from '../src/lib/social/visibility.ts';
import * as names from '../src/lib/social/display-name.ts';
function find(node,type){if(Array.isArray(node)){for(const child of node){const found=find(child,type);if(found)return found;}}else if(node?.props){if(node.type===type)return node;return find(node.props.children,type);}return null;}
test('a full eighty-code-point supplementary name fits actual search input and reaches the query boundary unchanged',()=>{
 const query='𠮷'.repeat(80),calls=[],exports={};
 const source=ts.transpileModule(readFileSync(new URL('../src/components/social/PeopleSearch.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const jsx=(type,props)=>({type,props});
 vm.runInNewContext(source,{exports,AbortController,fetch:async url=>{calls.push(url);return{ok:true,json:async()=>({people:[]})};},require(name){
  if(name==='react')return{useState:v=>[typeof v==='function'?v():v,()=>{}],useRef:v=>({current:v}),useEffect:()=>{},useCallback:f=>f};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'fragment'};
  if(name==='next-intl')return{useTranslations:()=>key=>key};
  if(name==='next/navigation')return{useRouter:()=>({})};
  if(name==='@/lib/social/display-name')return names;
  if(['next/link','@/components/Avatar','./SearchTabs','./PersonIdentity'].includes(name))return{default:name};
  if(name==='@/components/ui/Button')return{Button:'button'};
  if(name==='@/components/ui/Icon')return{Icon:'icon'};
  throw Error('Unexpected dependency '+name);
 }});
 const tree=exports.default({initialQuery:query,ownHandle:'owner',connections:[]});
 assert.ok(find(tree,'input').props.maxLength>=query.length,'HTML maxLength must admit the complete valid name');
 find(tree,'form').props.onSubmit({preventDefault(){}});
 assert.equal(calls.length,1);
 const submitted=new URL(calls[0],'https://fixture.invalid').searchParams.get('handle');
 assert.equal(submitted,query);assert.equal(socialSearchQuery(submitted),query);
});
test('name search counts code points without widening handle validation or accepting overlong queries',()=>{
 assert.equal(socialSearchQuery('  '+'🍚'.repeat(80)+'  '),'🍚'.repeat(80));
 for(const value of ['🍚'.repeat(81),'a'.repeat(81),'',' ','name\0',null])assert.equal(socialSearchQuery(value),null);
});
