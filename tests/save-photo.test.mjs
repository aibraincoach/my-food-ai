import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import ts from 'typescript';import {readFileSync} from 'node:fs';
const code=ts.transpileModule(readFileSync(new URL('../src/components/SavePhoto.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
async function save(share){
 const exports={},saved=[];vm.runInNewContext(code,{exports,require:()=>({}),navigator:{share,canShare:()=>true},document:{createElement:()=>({click(){saved.push([this.href,this.download]);}})}});
 await exports.shareOrDownloadPhoto({name:'lunch.jpg'},'blob:lunch');return saved;
}
const fail=name=>async()=>{throw Object.assign(Error(name),{name});};
test('#778 closing the share sheet saves nothing',async()=>assert.deepEqual(await save(fail('AbortError')),[]));
test('#778 a share that fails for any other reason downloads the photo',async()=>{for(const name of ['NotAllowedError','DataError','InvalidStateError'])assert.deepEqual(await save(fail(name)),[['blob:lunch','lunch.jpg']]);});
test('#778 a share that works downloads nothing more',async()=>assert.deepEqual(await save(async()=>{}),[]));
