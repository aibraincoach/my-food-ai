import test from 'node:test';import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';import {randomUUID,createHash} from 'node:crypto';import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs';import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';
test('both documented Node24 operator CLIs complete a real local-stack dry run without deleting source bytes',async()=>{
 assert.equal(Number(process.versions.node.split('.')[0]),24);assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');
 for(const key of ['NEXT_PUBLIC_SUPABASE_URL','SUPABASE_DB_URL'])assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env[key]).hostname));
 const dbUrl=new URL(process.env.SUPABASE_DB_URL);
 const inventoryProbe=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:readFileSync(new URL('../../scripts/r2-inventory.sql',import.meta.url),'utf8'),encoding:'utf8',timeout:20000,env:{...process.env,PGHOST:dbUrl.hostname,PGPORT:dbUrl.port,PGDATABASE:dbUrl.pathname.slice(1),PGUSER:decodeURIComponent(dbUrl.username),PGPASSWORD:decodeURIComponent(dbUrl.password),PGSSLMODE:'disable'}});
 assert.equal(inventoryProbe.status,0,inventoryProbe.stderr);
 assert.ok(process.env.TEST_ENV_FILE);const admin=createAdminClient(),dir=mkdtempSync(join(tmpdir(),'mfa-r2-cli-')),post=randomUUID(),bytes=new TextEncoder().encode('cli-photo');let path;
 const runtime=['--env-file='+process.env.TEST_ENV_FILE,'--import','./scripts/lib/server-only.mjs','--import','tsx'];
 // Dry-run creates a client but must make no R2 request; these invalid service
 // credentials cannot read/write any real bucket. All primary endpoints are local.
 const env={...process.env,R2_ACCOUNT_ID:'a'.repeat(32),R2_BUCKET:'local-cli-no-network',R2_ACCESS_KEY_ID:'SYNTHETIC_LOCAL_ACCESS',R2_SECRET_ACCESS_KEY:'synthetic-local-only-secret'};
 const run=(args)=>{const r=spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000,env});assert.equal(r.status,0,r.stderr+'\n'+r.stdout);return r.stdout;};
 try{
  const owner=await admin.from('profiles').select('id').limit(1).single();assert.equal(owner.error,null);path=owner.data.id+'/'+post+'/0.jpg';
  assert.equal((await admin.from('posts').insert({id:post,user_id:owner.data.id,caption:'CLI dry-run fixture',status:'ready'})).error,null);
  assert.equal((await admin.storage.from('media').upload(path,bytes,{contentType:'image/jpeg',cacheControl:'3600'})).error,null);
  assert.equal((await admin.from('post_media').insert({post_id:post,storage_path:path,kind:'photo'})).error,null);
  assert.equal((await admin.from('media_r2_copy').insert({path,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')})).error,null);
  const inventory=join(dir,'inventory.json'),count=join(dir,'count.json');run(['--env-file='+process.env.TEST_ENV_FILE,'scripts/r2-inventory.mjs',inventory]);
  const data=JSON.parse(readFileSync(inventory));assert.ok(data.chunks.some(c=>c.paths.includes(path)));
  writeFileSync(count,JSON.stringify({inventoryFile:inventory,inventoryCapturedAt:data.snapshot.capturedAt}),{mode:0o600});
  const copy=JSON.parse(run([...runtime,'scripts/r2-backfill.mts',inventory,join(dir,'copy'),'--dry-run']));assert.equal(copy.mode,'dry-run');assert.equal(copy.writes,0);assert.equal(copy.unsupportedMetadata,0);assert.equal(copy.missingNow,0);assert.ok(copy.planned>=1);
  const retire=JSON.parse(run([...runtime,'scripts/r2-retire-primary.mts',inventory,count,join(dir,'retire'),'--dry-run']));assert.equal(retire.mode,'dry-run');assert.ok(retire.eligible>=1);assert.equal(retire.unknownSize,0);
  const source=await admin.storage.from('media').download(path);assert.equal(source.error,null);assert.equal(await source.data.text(),'cli-photo');
 }finally{
  let removed;if(path)removed=await admin.storage.from('media').remove([path]);
  const deleted=await admin.from('posts').delete().eq('id',post);
  const certificate=path?await admin.from('media_r2_copy').delete().eq('path',path):null;
  if(removed)assert.equal(removed.error,null);assert.equal(deleted.error,null);if(certificate)assert.equal(certificate.error,null);
 }
});
