import * as errorCodes from '../src/lib/auth/error-codes.ts';
import * as sharedReturn from '../src/lib/auth/shared-return.ts';
import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync}from'node:fs';
test('old Welcome error addresses reach the single sign-in form without losing the banner',async()=>{
 const exports={},jsx=(type,props)=>({type,props});
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../src/app/(auth)/welcome/page.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>name==='@/lib/auth/error-codes'?errorCodes:name==='@/lib/auth/shared-return'?sharedReturn:name==='react/jsx-runtime'?{jsx,jsxs:jsx}:name==='react'?{Suspense:'suspense'}:name==='@/components/social/PublicFrontPage'?{default:'public-feed'}:{redirect:url=>{throw Object.assign(Error('redirect'),{url});}}});
 for(const error of ['credentialsMismatch']){const tree=exports.default({searchParams:Promise.resolve({error})});await assert.rejects(tree.props.children.type(tree.props.children.props),e=>{const u=new URL(e.url,'https://app.invalid');assert.equal(u.pathname,'/sign-in');assert.equal(u.searchParams.get('error'),error);return true;});}
 const tree=exports.default({searchParams:Promise.resolve({})}),result=await tree.props.children.type(tree.props.children.props);assert.equal(result.type,'public-feed');
});
