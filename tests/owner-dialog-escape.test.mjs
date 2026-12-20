import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
function escapeKeyModule(){
 const exported={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('src/app/admin/access/OwnerAgentConnections.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports:exported,require:name=>{
  if(name==='react')return{useState:()=>assert.fail('No render'),useEffect:()=>{},useRef:()=>({current:null})};
  if(name==='react/jsx-runtime')return require(name);
  if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};
  if(name==='@/lib/agents/owner-connection')return{ownerConnectionAddress:()=>'',ownerConnectionDate:()=>'',ownerLastUsedText:()=>null};
  if(name==='./owner-agents-actions')return{createOwnerAgentAction:async()=>assert.fail('No create'),revokeOwnerAgentAction:async()=>assert.fail('No revoke')};
  throw Error('Unexpected dependency '+name);
 }});
 return exported;
}
function escapeKey(){
 return escapeKeyModule().ownerDialogEscapeKey;
}
test('Escape closes Connect and Revoke, never drops an uncopied key',()=>{
 const key=escapeKey();
 assert.equal(key({which:'creating',copied:false,busy:false}),'dismiss');
 assert.equal(key({which:'creating',copied:false,busy:true}),null);
 assert.equal(key({which:'revoke',copied:false,busy:false}),'dismiss');
 assert.equal(key({which:'revoke',copied:false,busy:true}),null);
 assert.equal(key({which:'created',copied:true,busy:false}),'dismiss');
 assert.equal(key({which:'created',copied:false,busy:false}),'warn-leaving');
 assert.equal(key({which:'created',copied:false,busy:false,leaving:true}),'dismiss-warning');
 assert.equal(key({which:'created',copied:false,busy:true}),null);
 assert.equal(key(null),null);
});

test('a connection name with $ patterns survives the revoke title',()=>{
 const key=escapeKeyModule();
 assert.equal(key.fill('Revoke {name}',{name:'A $& B'}),'Revoke A $& B');
 assert.equal(key.fill('{name} revoked',{name:"A $' B"}),"A $' B revoked");
});
