// Bounded HTTP contract test; uses only a temporary directory and an owned child.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createServer} from 'node:net';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';

async function unusedLoopbackPort(){
 const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');
 const {port}=server.address();await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));return port;
}
function ready(child){
 return new Promise((resolve,reject)=>{
  let output='';const timer=setTimeout(()=>finish(Error('Gateway readiness timed out: '+output)),10000);
  const data=chunk=>{output=(output+chunk).slice(-4000);if(output.includes('Isolated test gateway ready'))finish();};
  const error=error=>finish(error),exit=code=>finish(Error('Gateway exited before readiness: '+code+' '+output));
  function finish(problem){clearTimeout(timer);child.stdout.off('data',data);child.off('error',error);child.off('exit',exit);problem?reject(problem):resolve();}
  child.stdout.on('data',data);child.stderr.on('data',chunk=>{output=(output+chunk).slice(-4000);});child.once('error',error);child.once('exit',exit);
 });
}
async function stop(child){
 if(!child||child.exitCode!==null||child.signalCode!==null)return;
 await new Promise(resolve=>{
  const timer=setTimeout(()=>child.kill('SIGKILL'),2000);
  child.once('exit',()=>{clearTimeout(timer);resolve();});child.kill('SIGTERM');
 });
}
test('local gateway distinguishes authorized object misses from denied access and real filesystem errors',{timeout:25000},async t=>{
 const dir=await mkdtemp(path.join(tmpdir(),'mfa-gateway-contract-'));let child;
 try{
  const port=await unusedLoopbackPort(),secret='isolated-gateway-contract-secret';
  const jwt=payload=>{const a=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url'),b=Buffer.from(JSON.stringify(payload)).toString('base64url');return a+'.'+b+'.'+createHmac('sha256',secret).update(a+'.'+b).digest('base64url');};
  const headers={Authorization:'Bearer '+jwt({role:'service_role'})};
  await mkdir(path.join(dir,'media','owner','directory'),{recursive:true});
  await writeFile(path.join(dir,'media','owner','existing.jpg'),'fixture-object');
  child=spawn(process.execPath,[fileURLToPath(new URL('./fixtures/local-gateway.mjs',import.meta.url))],{stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,MFA_TEST_DISPOSABLE:'1',SUPABASE_DB_URL:'postgresql://unused:unused@127.0.0.1:1/no_database',TEST_GATEWAY_PORT:String(port),TEST_JWT_SECRET:secret,TEST_STORAGE_DIR:dir,TEST_AUTH_PORT:'1',TEST_REST_PORT:'1'}});
  await ready(child);
  const request=async(key,{method='GET',authorized=true,authHeaders}={})=>{
   const response=await fetch(`http://127.0.0.1:${port}/storage/v1/object/authenticated/${key}`,{method,headers:authHeaders??(authorized?headers:{}),signal:AbortSignal.any([t.signal,AbortSignal.timeout(3000)])});
   const body=await response.text();return {status:response.status,body,length:response.headers.get('content-length')};
  };
  for(const method of ['GET','HEAD']){
   const existing=await request('media/owner/existing.jpg',{method});assert.equal(existing.status,200);assert.equal(existing.body,method==='GET'?'fixture-object':'');assert.equal(existing.length,'14');
   const missing=await request('media/owner/missing.sharp-v1-640.webp',{method});assert.equal(missing.status,400);
   if(method==='GET')assert.deepEqual(JSON.parse(missing.body),{statusCode:'404',message:'Object not found'});else assert.equal(missing.body,'');
   const denied=await request('media/owner/missing.sharp-v1-640.webp',{method,authorized:false});assert.equal(denied.status,403);
   const foreign=await request('media/owner/missing.sharp-v1-640.webp',{method,authHeaders:{Authorization:'Bearer '+jwt({role:'authenticated',sub:'other-owner'})}});assert.equal(foreign.status,403);
   const filesystemError=await request('media/owner/directory',{method});assert.equal(filesystemError.status,400);
   if(method==='GET')assert.deepEqual(JSON.parse(filesystemError.body),{message:'Local fixture storage failure'});
   const invalid=await request('other/owner/missing.jpg',{method});assert.equal(invalid.status,404);
  }
 }finally{await stop(child);await rm(dir,{recursive:true,force:true});}
});
