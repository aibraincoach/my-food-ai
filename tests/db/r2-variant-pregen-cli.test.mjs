import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {randomUUID,createHash} from 'node:crypto';import {mkdtempSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import {createServer} from 'node:http';import sharp from 'sharp';
import {S3Client,PutObjectCommand,GetObjectCommand,ListObjectsV2Command,DeleteObjectsCommand} from '@aws-sdk/client-s3';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
test('real variant CLI dry-run, dual-health refusal, changed DB fence, execute and certificate read-back',{skip:process.env.TEST_R2_FLOW!=='1'},async()=>{
 assert.equal(Number(process.versions.node.split('.')[0]),24);assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 for(const name of ['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL'])assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[name]).hostname));
 assert.ok(process.env.TEST_ENV_FILE);const db=createAdminClient(),post=randomUUID(),sharedPost=randomUUID(),dir=mkdtempSync(join(tmpdir(),'mfa-pregen-cli-')),sqlUrl=new URL(process.env.SUPABASE_DB_URL),hash=b=>createHash('sha256').update(b).digest('hex');
 const s3=new S3Client({region:'auto',endpoint:'https://'+process.env.R2_ACCOUNT_ID+'.r2.cloudflarestorage.com',credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY},maxAttempts:1});
 const sql=input=>{const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:10000,env:{...process.env,PGHOST:sqlUrl.hostname,PGPORT:sqlUrl.port,PGDATABASE:sqlUrl.pathname.slice(1),PGUSER:decodeURIComponent(sqlUrl.username),PGPASSWORD:decodeURIComponent(sqlUrl.password),PGSSLMODE:'disable'}});assert.equal(r.status,0,'Local SQL fixture failed');return r.stdout;};
 let path,prefix,admitted=false,mode='supabase',trigger=false;const paths=[],functionName='pregen_fence_'+post.replaceAll('-','');
 const server=createServer((req,res)=>{assert.equal(req.url,'/api/health');res.setHeader('content-type','application/json');res.end(JSON.stringify({media:{ok:true,writeMode:mode,readMode:'supabase'}}));});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 const run=async(flags=[])=>{
  // Async child: the real HTTP health server must remain able to answer.
  const{spawn}=await import('node:child_process');return await new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--env-file='+process.env.TEST_ENV_FILE,'--import','./scripts/lib/server-only.mjs','--import','tsx','scripts/r2-pregen-variants.mts',dir,...flags],{env:{...process.env,NEXT_PUBLIC_SITE_URL:origin,APP_URL:origin},stdio:['ignore','pipe','pipe']});let stdout='',stderr='';const timer=setTimeout(()=>{child.kill('SIGTERM');reject(Error('Variant CLI exceeded test deadline'));},90000);child.stdout.on('data',b=>stdout+=b);child.stderr.on('data',b=>stderr+=b);child.on('error',reject);child.on('close',status=>{clearTimeout(timer);resolve({status,stdout,stderr});});});};
 const list=async()=>{const r=await s3.send(new ListObjectsV2Command({Bucket:process.env.R2_BUCKET,Prefix:prefix,MaxKeys:1000}));assert.equal(r.IsTruncated,false);return r.Contents??[];};
 try{
 const owner=await db.from('profiles').select('id').limit(1).single();assert.equal(owner.error,null);prefix=owner.data.id+'/'+post+'/';path=prefix+'0.jpg';paths.push(path,...[320,640,1080,1200,1600].map(w=>prefix+'0.sharp-v2-'+w+'.webp'));assert.equal((await list()).length,0);admitted=true;
 const bytes=await sharp({create:{width:20,height:20,channels:3,background:'orange'}}).jpeg().toBuffer();
 assert.equal((await db.from('posts').insert({id:post,user_id:owner.data.id,status:'ready'})).error,null);
 assert.equal((await db.storage.from('media').upload(path,bytes,{contentType:'image/jpeg',upsert:false})).error,null);
 assert.equal((await db.from('post_media').insert({post_id:post,storage_path:path,kind:'photo'})).error,null);
 await s3.send(new PutObjectCommand({Bucket:process.env.R2_BUCKET,Key:path,Body:bytes,ContentType:'image/jpeg',IfNoneMatch:'*'}));
 assert.equal((await db.from('media_r2_copy').insert({path,bytes:bytes.length,sha256:hash(bytes)})).error,null);
 assert.equal((await db.from('posts').insert({id:sharedPost,user_id:owner.data.id,status:'ready'})).error,null);
 assert.equal((await db.from('post_media').insert({post_id:sharedPost,storage_path:path,kind:'photo'})).error,null);
 const dry=await run();assert.equal(dry.status,0,dry.stderr);const plan=JSON.parse(dry.stdout.trim().split('\n').at(-1));assert.equal(plan.writes,0);assert.equal(plan.missingOriginals,0);assert.equal(plan.toCertify,5);assert.equal(plan.globalOriginals,1,'A shared storage path is planned once');
 const gate=await run(['--execute']);assert.notEqual(gate.status,0);assert.match(gate.stderr,/Pre-generation requires dual writes/);assert.equal((await list()).length,1);
 mode='dual';
 sql('create function public."'+functionName+'"() returns trigger language plpgsql as $$begin if new.bucket_id=\'media\' and new.name=\''+paths[1]+'\' then update storage.objects set version=gen_random_uuid()::text where bucket_id=\'media\' and name=\''+path+'\'; end if;return new;end;$$;create trigger "'+functionName+'" after insert on storage.objects for each row execute function public."'+functionName+'"();');trigger=true;
 const fenced=await run(['--execute']);assert.notEqual(fenced.status,0);assert.match(fenced.stderr,/Original generation changed/);const noCert=await db.from('media_r2_copy').select('path').in('path',paths.slice(1));assert.equal(noCert.error,null);assert.equal(noCert.data.length,0);
 sql('drop trigger "'+functionName+'" on storage.objects;drop function public."'+functionName+'"();');trigger=false;
 const execute=await run(['--execute','--resume']);assert.equal(execute.status,0,execute.stderr+'\n'+execute.stdout);const result=JSON.parse(execute.stdout.trim().split('\n').at(-1));assert.equal(result.certified,5);assert.equal(result.complete,true);
 const certs=await db.from('media_r2_copy').select('path,bytes,sha256').in('path',paths.slice(1));assert.equal(certs.error,null);assert.equal(certs.data.length,5);
 for(const cert of certs.data){const primary=await db.storage.from('media').download(cert.path);assert.equal(primary.error,null);const primaryBytes=Buffer.from(await primary.data.arrayBuffer()),r2=await s3.send(new GetObjectCommand({Bucket:process.env.R2_BUCKET,Key:cert.path})),r2Bytes=Buffer.from(await r2.Body.transformToByteArray());assert.equal(hash(primaryBytes),cert.sha256);assert.equal(hash(r2Bytes),cert.sha256);assert.equal(r2Bytes.length,cert.bytes);}
 const corruptPath=prefix+'bad.jpg',corrupt=Buffer.from('certified non-image original');paths.push(corruptPath,...[320,640,1080,1200,1600].map(w=>prefix+'bad.sharp-v2-'+w+'.webp'));
 assert.equal((await db.storage.from('media').upload(corruptPath,corrupt,{contentType:'image/jpeg',upsert:false})).error,null);
 assert.equal((await db.from('post_media').insert({post_id:post,storage_path:corruptPath,kind:'photo',position:1})).error,null);
 await s3.send(new PutObjectCommand({Bucket:process.env.R2_BUCKET,Key:corruptPath,Body:corrupt,ContentType:'image/jpeg',IfNoneMatch:'*'}));
 assert.equal((await db.from('media_r2_copy').insert({path:corruptPath,bytes:corrupt.length,sha256:hash(corrupt)})).error,null);
 const skip=await run(['--execute','--resume']);assert.equal(skip.status,0,skip.stderr);const skipped=JSON.parse(skip.stdout.trim().split('\n').at(-1));assert.equal(skipped.unsupported,5);assert.equal(skipped.certified,0);assert.equal(skipped.complete,true);
 const resume=await run(['--resume']);assert.equal(resume.status,0,resume.stderr);const resumed=JSON.parse(resume.stdout.trim().split('\n').at(-1));assert.equal(resumed.toCertify,0);assert.equal(resumed.unsupportedWidths,5);assert.equal(resumed.unsupportedOriginals[0].path,corruptPath);assert.equal(resumed.unsupportedOriginals[0].sha256,hash(corrupt));assert.equal(resumed.unsupportedOriginals[0].post_id,post);assert.equal(resumed.unsupportedOriginals[0].status,'ready');
 const retained=await s3.send(new GetObjectCommand({Bucket:process.env.R2_BUCKET,Key:corruptPath}));assert.equal(hash(Buffer.from(await retained.Body.transformToByteArray())),hash(corrupt));
 }finally{
  const errors=[];if(trigger)try{sql('drop trigger if exists "'+functionName+'" on storage.objects;drop function if exists public."'+functionName+'"();');}catch(e){errors.push(e);}
  if(admitted){try{const objects=await list();if(objects.length){const removed=await s3.send(new DeleteObjectsCommand({Bucket:process.env.R2_BUCKET,Delete:{Objects:objects.map(o=>({Key:o.Key}))}}));assert.equal(removed.Errors?.length??0,0);}assert.equal((await list()).length,0);console.log(JSON.stringify({proof:'variant-pregen-real-cli',prefix,remainingAfterCleanup:0}));}catch(e){errors.push(e);}}
  if(paths.length){const removed=await db.storage.from('media').remove(paths);if(removed.error)errors.push(removed.error);const certificates=await db.from('media_r2_copy').delete().in('path',paths);if(certificates.error)errors.push(certificates.error);}
  const deleted=await db.from('posts').delete().in('id',[post,sharedPost]);if(deleted.error)errors.push(deleted.error);
  s3.destroy();server.closeAllConnections();await new Promise(r=>server.close(r));assert.equal(errors.length,0,'Fixture cleanup failed');
 }
});
