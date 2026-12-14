import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,createHash} from 'node:crypto';import {mkdtempSync,writeFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
import {createAdminClient} from '../../src/lib/supabase/admin.ts';import {psqlRead} from '../../scripts/lib/psql-read.mjs';import {disposalInspectSql,disposeObsoleteChunk} from '../../scripts/lib/r2-obsolete-disposal.mjs';
test('obsolete disposal checks every approved class against real SQL and refuses referenced bytes',async()=>{
 assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');for(const key of ['SUPABASE_DB_URL','NEXT_PUBLIC_SUPABASE_URL'])assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env[key]).hostname));
 const admin=createAdminClient(),media=admin.storage.from('media'),owner=(await admin.from('profiles').select('id').limit(1).single()).data.id,post=randomUUID(),missingOwner=randomUUID(),dir=mkdtempSync(join(tmpdir(),'mfa-disposal-'));
 const specs=[['obsolete_derivative',`${owner}/${post}/0.sharp-v1-320.webp`],['draft',`${owner}/${randomUUID()}/0.sharp-v1-1080.webp`],['other_meal_object',`${owner}/${post}/masks/2.png`],['restorable',`${owner}/${post}/cards/${randomUUID()}/card.png`],['other_account_object',`${owner}/${randomUUID()}/cards/${randomUUID()}/card.png`],['orphan_candidate',`${missingOwner}/${randomUUID()}/0.jpg`]];
 const paths=specs.map(([,p])=>p);const referenced=`${owner}/${post}/1.sharp-v1-320.webp`;paths.push(referenced);
 const inspect=async names=>JSON.parse(psqlRead(disposalInspectSql(),{variables:{paths:JSON.stringify(names)}}));
 const remove=async names=>assert.equal((await media.remove(names)).error,null);
 try{
  assert.equal((await admin.from('posts').insert({id:post,user_id:owner,status:'ready',caption:'obsolete disposal fixture'})).error,null);
  for(const path of paths)assert.equal((await media.upload(path,new TextEncoder().encode('obsolete'),{contentType:'image/webp'})).error,null);
  assert.equal((await admin.from('post_media').insert({post_id:post,storage_path:referenced,kind:'photo'})).error,null);
  const raw=await inspect(paths);assert.equal(raw.length,7);const byPath=new Map(raw.map(r=>[r.path,r]));const rows=specs.map(([kind,path])=>{const {referenced,...row}=byPath.get(path);assert.equal(referenced,false,path);return{...row,class:kind,references:[]};});
  const manifest=join(dir,'manifest.json'),inventory=join(dir,'inventory.json'),manifestBytes=JSON.stringify(rows);writeFileSync(manifest,manifestBytes);writeFileSync(inventory,JSON.stringify({snapshot:{objects:rows}}));
  const dry=spawnSync(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','tsx','scripts/r2-dispose-obsolete.mts',inventory,manifest,createHash('sha256').update(manifestBytes).digest('hex'),join(dir,'journal'),'--dry-run'],{encoding:'utf8',timeout:30000,env:process.env});assert.equal(dry.status,0,dry.stdout+'\n'+dry.stderr);assert.equal(JSON.parse(dry.stdout).present,6);
  const guarded={...byPath.get(referenced),class:'obsolete_derivative',references:[]};delete guarded.referenced;
  let removed=false;await assert.rejects(disposeObsoleteChunk([guarded],{inspect,remove:async()=>{removed=true;},record:async()=>{}}),/Referenced/);assert.equal(removed,false);
  const records=[];const result=await disposeObsoleteChunk(rows,{inspect,remove,record:async r=>records.push(r)});assert.equal(result.removed,6);assert.equal(records.filter(r=>r.state==='removed').length,6);assert.equal((await inspect(specs.map(([,p])=>p))).length,0);assert.equal((await media.download(referenced)).error,null,'referenced bytes survive');
 }finally{await remove(paths);assert.equal((await admin.from('posts').delete().eq('id',post)).error,null);}
});
