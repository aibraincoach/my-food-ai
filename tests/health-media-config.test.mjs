import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {validateMediaModes} from '../src/lib/media/store/read-mode.ts';
const code=ts.transpileModule(readFileSync(new URL('../src/app/api/health/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const fixture={R2_ACCOUNT_ID:'private-account-fixture',R2_BUCKET:'private-bucket-fixture',R2_ACCESS_KEY_ID:'private-access-fixture',R2_SECRET_ACCESS_KEY:'private-secret-fixture'};
async function response(env,{ok=true,r2='ok'}={}){
 const exports={},logs=[];
 const deps={'@/lib/media/store/write-server':{configuredR2MediaStore:async()=>{if(r2==='invalid')throw Error('invalid fixture');return {probe:async()=>r2==='denied'?{data:null,error:{kind:'denied'}}:r2==='offline'?{data:null,error:{kind:'failed'}}:{data:{ok:true},error:null}};}},'@/lib/media/store/read-mode':{validateMediaModes},'@/lib/health/probe':{probeHealth:async()=>({database:{ok,ms:1},model:{ok:true,ms:2}})},'next/server':{NextResponse:{json:(body,init)=>({body,...init})}}};
 vm.runInNewContext(code,{exports,Boolean,process:{env},console:{log:(...args)=>logs.push(args),error:(...args)=>logs.push(args)},require:name=>{assert.ok(name in deps,name);return deps[name];}});
 const actual=await exports.GET();assert.deepEqual(logs,[]);
 const serialized=JSON.stringify(actual.body);
 for(const name of Object.keys(fixture))assert.ok(!serialized.includes(name));
 for(const value of Object.values(fixture))assert.ok(!serialized.includes(value));
 return {...actual,body:JSON.parse(serialized)};
}
test('all four configured values expose only boolean presence and default primary mode',async()=>{
 const actual=await response(fixture);assert.deepEqual(actual.body.media,{r2Configured:true,readMode:'supabase',writeMode:'supabase',ok:true});assert.equal(actual.status,200);assert.equal(actual.headers['Cache-Control'],'no-store');
});
for(const name of Object.keys(fixture))for(const value of [undefined,''])test('each absent or empty setting makes presence false without diagnostics',async()=>{
 const actual=await response({...fixture,[name]:value});assert.deepEqual(actual.body.media,{r2Configured:false,readMode:'supabase',writeMode:'supabase',ok:true});
});
test('dual is reported but arbitrary write-mode values cannot be reflected',async()=>{
 assert.equal((await response({...fixture,MEDIA_WRITE_MODE:'dual'})).body.media.writeMode,'dual');
 const actual=await response({...fixture,MEDIA_WRITE_MODE:'private-mistaken-secret'});assert.equal(actual.body.media.writeMode,'invalid');assert.ok(!JSON.stringify(actual.body).includes('private-mistaken-secret'));
});
test('media presence does not override failed backend health',async()=>{
 const actual=await response(fixture,{ok:false});assert.equal(actual.status,503);assert.equal(actual.body.database.ok,false);assert.equal(actual.body.media.r2Configured,true);
});

test('health refuses R2-only writes with Supabase reads',async()=>{
 const actual=await response({...fixture,MEDIA_WRITE_MODE:'r2-only',MEDIA_READ_MODE:'supabase'});
 assert.equal(actual.status,503);assert.equal(actual.body.media.writeMode,'invalid');assert.ok(actual.body.media.configurationError);
 const valid=await response({...fixture,MEDIA_WRITE_MODE:'r2-only',MEDIA_READ_MODE:'r2'});
 assert.equal(valid.status,200);assert.equal(valid.body.media.writeMode,'r2-only');
});

for(const fault of ['missing','invalid','denied','offline'])test('R2 modes report media.ok=false for '+fault+' credentials/access',async()=>{
 const env={...fixture,MEDIA_READ_MODE:'r2',MEDIA_WRITE_MODE:'dual'};if(fault==='missing')delete env.R2_SECRET_ACCESS_KEY;
 const actual=await response(env,{r2:fault});assert.equal(actual.status,503);assert.equal(actual.body.media.ok,false);assert.ok(actual.body.media.reason);
});
