import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {randomUUID,createHash} from 'node:crypto';import {mkdtempSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';import sharp from 'sharp';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
test('real Node24 variant CLI dry-run reads local referenced rows and lists R2 without writing', {skip:process.env.TEST_R2_FLOW!=='1'},async()=>{
 assert.equal(Number(process.versions.node.split('.')[0]),24);assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 for(const name of ['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL'])assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env[name]).hostname));
 assert.ok(process.env.TEST_ENV_FILE);const db=createAdminClient(),post=randomUUID(),dir=mkdtempSync(join(tmpdir(),'mfa-pregen-cli-'));let path;
 try{const owner=await db.from('profiles').select('id').limit(1).single();assert.equal(owner.error,null);path=owner.data.id+'/'+post+'/0.jpg';const bytes=await sharp({create:{width:20,height:20,channels:3,background:'orange'}}).jpeg().toBuffer();
 assert.equal((await db.from('posts').insert({id:post,user_id:owner.data.id,status:'ready'})).error,null);
 assert.equal((await db.storage.from('media').upload(path,bytes,{contentType:'image/jpeg',upsert:false})).error,null);
 assert.equal((await db.from('post_media').insert({post_id:post,storage_path:path,kind:'photo'})).error,null);
 assert.equal((await db.from('media_r2_copy').insert({path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})).error,null);
 const result=spawnSync(process.execPath,['--env-file='+process.env.TEST_ENV_FILE,'--import','./scripts/lib/server-only.mjs','--import','tsx','scripts/r2-pregen-variants.mts',dir],{env:process.env,encoding:'utf8',timeout:60000,maxBuffer:2<<20});assert.equal(result.status,0,result.stderr+'\n'+result.stdout);
 const report=JSON.parse(result.stdout.trim().split('\n').at(-1));assert.equal(report.mode,'dry-run');assert.equal(report.writes,0);assert.ok(report.originals>=1);for(const count of Object.values(report.missingByWidth))assert.ok(count>=1);
 const source=await db.storage.from('media').download(path);assert.equal(source.error,null);assert.deepEqual(Buffer.from(await source.data.arrayBuffer()),bytes);
 }finally{let removed;if(path)removed=await db.storage.from('media').remove([path]);const deleted=await db.from('posts').delete().eq('id',post);const certificate=path?await db.from('media_r2_copy').delete().eq('path',path):null;if(removed)assert.equal(removed.error,null);assert.equal(deleted.error,null);if(certificate)assert.equal(certificate.error,null);}
});
