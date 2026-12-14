// #1486 recovery for photos proved to have no screening row before retirement.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {S3Client, GetObjectCommand} from '@aws-sdk/client-s3';
import {disposalTarget} from './lib/r2-disposal-target.mjs';
import {psqlRead} from './lib/psql-read.mjs';
import {applyScreenRecovery,PRE_SCREENING_CUTOFF,screenRecoverySql,uuid} from './lib/r2-screen-recovery.mjs';

const args=process.argv.slice(2);
assert.ok(args.length===3||args.length===4);
const [manifestFile,approvedSha,postId,flag]=args;
assert.ok(manifestFile&&approvedSha&&postId&&(flag===undefined||flag==='--execute'));
assert.match(postId,uuid);
const target=disposalTarget(process.env);
const raw=readFileSync(manifestFile);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(raw),approvedSha,'Manifest SHA does not match approval');
const manifest=JSON.parse(raw);
assert.equal(manifest.summary.paused,PRE_SCREENING_CUTOFF);
assert.equal(manifest.summary.applied,'2026-12-13T11:45:44Z');
assert.equal(manifest.summary.disposalPhotoTriggerMatches,0);
const rows=manifest.rows.filter(row=>row.post_id===postId&&row.action==='historical-candidate').map(row=>{
  assert.ok(!row.human_decisions && row.verdict==='pending' && !row.released && !row.decided_at && !row.source_sha256);
  for(const timestamp of [row.post_created,row.originalCreated,row.originalUpdated,row.first_finished_analysis,
    ...[row.feedCreated,row.feedUpdated,row.attached_at].filter(Boolean)]){
    assert.ok(Date.parse(timestamp)<Date.parse(PRE_SCREENING_CUTOFF),'Historical evidence is missing or changed');
  }
  return {media_id:row.media_id,post_id:row.post_id,generation:row.generation,storage_path:row.storage_path,...row.certificate};
});
assert.ok(rows.length,'No approved historical proof for this meal');
const preview=JSON.parse(psqlRead(screenRecoverySql(rows,false)));
if(flag!=='--execute'||preview.matched.length===0){
  console.log(JSON.stringify({postId,manifestSha:approvedSha,mode:'dry-run',...preview}));
} else {
  const response=await fetch(new URL('/api/health',target.healthOrigin),{cache:'no-store',signal:AbortSignal.timeout(10000)});
  assert.equal(response.ok,true,'Production health is not OK');
  const health=await response.json();
  assert.equal(health.media?.ok,true);
  assert.equal(health.media?.readMode,'r2');
  assert.equal(health.media?.writeMode,'r2-only');
  const r2=new S3Client({
    region:'auto',endpoint:process.env.R2_ENDPOINT?.trim()||'https://'+process.env.R2_ACCOUNT_ID+'.r2.cloudflarestorage.com',
    credentials:{accessKeyId:process.env.R2_ACCESS_KEY_ID,secretAccessKey:process.env.R2_SECRET_ACCESS_KEY},maxAttempts:1
  });
  try{
    for(const row of rows.filter(row=>preview.matched.includes(row.media_id))){
      const object=await r2.send(new GetObjectCommand({Bucket:process.env.R2_BUCKET,Key:row.storage_path}),{abortSignal:AbortSignal.timeout(15000)});
      assert.equal(object.ContentLength,row.bytes,'R2 certificate byte count changed');
      const data=await object.Body.transformToByteArray();
      assert.equal(data.length,row.bytes);
      assert.equal(hash(data),row.sha256,'R2 certificate SHA changed');
    }
  }finally{
    r2.destroy();
  }
  const admissible=rows.filter(row=>preview.matched.includes(row.media_id));
  const result=applyScreenRecovery(admissible);
  const after=JSON.parse(psqlRead(`select json_build_object('nonOwnerAllowed',public.photo_screen_allows('${postId}',null),
    'removedPresent',(select count(*) from public.post_photo_screens where media_id in
       (select jsonb_array_elements_text(:'removed'::jsonb)::uuid)));`,{variables:{removed:JSON.stringify(result.matched)}}));
  assert.equal(after.removedPresent,0,'Removed screening row is present on read-back');
  console.log(JSON.stringify({postId,manifestSha:approvedSha,mode:'execute',removed:result.matched,
    skipped:[...preview.skipped,...result.skipped],...after}));
}
