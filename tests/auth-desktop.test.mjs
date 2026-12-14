import {englishIntl,englishIntlServer} from './fixtures/english-intl.mjs';
import test from 'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync,existsSync}from'node:fs';
function load(){const path=new URL('../src/app/(auth)/_components/AuthShell.tsx',import.meta.url);if(!existsSync(path))return null;const jsx=(type,props)=>({type,props});const deps={'next-intl':englishIntl,'next-intl/server':englishIntlServer,'react/jsx-runtime':{jsx,jsxs:jsx},'@/lib/theme/font':{font:{className:'font'}},'./AuthProduct':{AuthProduct:'product'},'./AuthShell.css':{}};const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>{assert.ok(n in deps,n);return deps[n];}});return exports.AuthShell;}
const text=t=>t==null?'':Array.isArray(t)?t.map(text).join(''):typeof t==='object'?text(t.props?.children):String(t);
const nodes=t=>!t?[]:Array.isArray(t)?t.flatMap(nodes):typeof t==='object'?[t,...nodes(t.props?.children)]:[];
test('email-first pages show one form pane with no sample desktop product',()=>{
 const Shell=load(),tree=Shell({children:'real-form',emailFirst:true}),all=nodes(tree);
 assert.equal(tree.type,'main');assert.equal(all.filter(n=>n.type==='product').length,0);
 const panes=all.filter(n=>n.type==='section');
 assert.equal(panes.length,1);assert.equal(text(panes[0]),'real-form');
});
test('the existing joined-user recovery shell retains its product pane',()=>{
 const Shell=load(),all=nodes(Shell({children:'real-form'}));
 assert.equal(all.filter(n=>n.type==='product').length,1);
 assert.equal(all.filter(n=>n.type==='section').length,2);
});
test('all auth pages use the same shell without retaining their old main wrappers',()=>{for(const name of['sign-in','sign-up','choose-handle','reset-password','new-password']){const code=readFileSync(new URL('../src/app/(auth)/'+name+'/page.tsx',import.meta.url),'utf8');assert.match(code,/<AuthShell/);assert.doesNotMatch(code,/<main/);}});
