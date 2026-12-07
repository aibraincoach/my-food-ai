import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
import * as displayName from '../src/lib/social/display-name.ts';
const source=ts.transpileModule(readFileSync(new URL('../src/components/ProfileNameControl.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
function editor({initialName='Ray',reject=false}={}){
 let index=0,refreshes=0;const cells=[],calls=[],exports={},jsx=(type,props)=>({type,props});
 vm.runInNewContext(source,{exports,JSON,Error,fetch:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return Response.json(reject?{message_code:'unknownFailure'}:{display_name:displayName.parseDisplayName(JSON.parse(options.body).display_name).value},{status:reject?503:200});},require(name){
  if(name==='react')return{useState(initial){const i=index++;if(!(i in cells))cells[i]=initial;return[cells[i],value=>{cells[i]=value}];}};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx,Fragment:'Fragment'};
  if(name==='next/navigation')return{useRouter:()=>({refresh(){refreshes++}})};
  if(name==='next-intl')return{useTranslations:()=>key=>key};
  if(name==='@/lib/social/display-name')return displayName;
  if(name.endsWith('/Sheet'))return{Sheet:'Sheet'};if(name.endsWith('/Field'))return{Field:'Field'};if(name.endsWith('/Button'))return{Button:'Button'};throw Error(name);
 }});
 return{calls,refreshes:()=>refreshes,render(){index=0;return exports.default({initialName});}};
}
function find(node,predicate){if(Array.isArray(node)){for(const child of node){const found=find(child,predicate);if(found)return found;}}else if(node?.props){if(predicate(node))return node;return find(node.props.children,predicate);}return null;}
for(const value of ['  Ray Tan  ','田中 太郎',''])test(`profile editor saves/clears only after server success: ${JSON.stringify(value)}`,async()=>{
 const f=editor();let tree=f.render();find(tree,n=>n.type==='button').props.onClick();tree=f.render();assert.equal(find(tree,n=>n.type==='Sheet').props.open,true);
 find(tree,n=>n.type==='Field').props.onChange({target:{value}});tree=f.render();await find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});tree=f.render();
 assert.deepEqual(f.calls,[{url:'/api/profile/display-name',body:{display_name:value}}]);assert.equal(f.refreshes(),1);assert.equal(find(tree,n=>n.type==='Sheet').props.open,false);
});
test('failed save keeps the editor/value and displays a retryable error; invalid length makes no request',async()=>{
 const f=editor({reject:true});let tree=f.render();find(tree,n=>n.type==='button').props.onClick();tree=f.render();find(tree,n=>n.type==='Field').props.onChange({target:{value:'田中'}});tree=f.render();await find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});tree=f.render();
 assert.equal(f.refreshes(),0);assert.equal(find(tree,n=>n.type==='Sheet').props.open,true);assert.equal(find(tree,n=>n.type==='Field').props.value,'田中');assert.ok(find(tree,n=>n.props.role==='alert'));
 find(tree,n=>n.type==='Field').props.onChange({target:{value:'a'.repeat(81)}});tree=f.render();assert.equal(find(tree,n=>n.type==='Button').props.disabled,true);await find(tree,n=>n.type==='form').props.onSubmit({preventDefault(){}});assert.equal(f.calls.length,1);
});
