// node --env-file=<private env> --import ./scripts/lib/server-only.mjs --import tsx scripts/restore-photo-outlines.mts plan <post UUID> <new private directory>
// execute <directory> --approve <plan SHA256> --mapping <file> --approve-mapping <SHA256>
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import{createHash,randomUUID}from'node:crypto';
import{createAdminClient}from'../src/lib/supabase/admin';
import{loadFirstPhoto,segmentPost,identifyMeal}from'../src/lib/pipeline/analyze';
import{uploadSelectedMasks}from'../src/lib/pipeline/selected-masks';
import{traceContext}from'../src/lib/trace/context';
import{serviceWriteMediaStore}from'../src/lib/media/store/write-server';
import{matchOutlineRegions,executeOutlinePlan,readApprovedOutlineExecution}from'./lib/outline-only';
import{readOutlineSnapshot,commitOutlinePatches,outlineErrorEvidence,isOutlineCommitOutcomeUnknown}from'./lib/outline-sql.mjs';
import{disposalTarget}from'./lib/r2-disposal-target.mjs';
const sha=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
const [mode,...args]=process.argv.slice(2),target=disposalTarget(process.env),admin=createAdminClient();
assert.ok(mode==='plan'||mode==='execute','Expected plan or execute');
const health=await fetch(new URL('/api/health',target.healthOrigin),{signal:AbortSignal.timeout(10000)});assert.equal(health.status,200);const live=await health.json();assert.equal(live.media?.ok,true);assert.equal(live.media?.writeMode,'dual','Outline restoration requires verified dual writes');assert.equal(process.env.MODEL_PROVIDER,'meta');
const save=(file:string,value:unknown)=>fs.writeFileSync(file,JSON.stringify(value,null,1),{mode:0o600,flag:'wx'});
const plannedIds=new Set(['0ff53e80-5ff7-4127-9636-cabfdabc26ea','349302ff-ac30-4829-9ece-b129a015bd09','6046975e-14a7-42b7-a6d7-a8012cb188d4','1e0fe550-de71-461e-af51-f5d9fafc9d7e','bdb29ac2-0f74-4d08-ada1-7e6cc8e8e0af']);
if(mode==='plan'){
 assert.equal(args.length,2);const[postId,directory]=args;assert.ok(plannedIds.has(postId)||process.env.MFA_TEST_DISPOSABLE==='1','Meal outside the five approved #1486 candidates');assert.ok(!fs.existsSync(directory),'Preserve prior evidence; choose a new directory');fs.mkdirSync(directory,{mode:0o700});
 const before=readOutlineSnapshot(postId);assert.equal(before.status,'ready');assert.equal(before.identifyHost,'openai');
 const pending=await admin.from('jobs').select('id',{count:'exact',head:true}).eq('post_id',postId).in('status',['queued','running']);assert.equal(pending.error,null);assert.equal(pending.count,0,'Wait for active meal jobs');
 const photo=await loadFirstPhoto(admin,postId),traceRows:Record<string,unknown>[]=[];
 const named=await traceContext.run({postId,traceRows,deadlineAt:Date.now()+120000},async()=>identifyMeal(photo.bytes,'image/jpeg',before.caption,await segmentPost(admin,postId,before.ownerId,photo),'',[], '','meta',before.authorLocale));
 assert.ok(traceRows.some(r=>r.kind==='sam')&&traceRows.some(r=>r.kind==='spark_identify'),'Expected SAM and identify calls');assert.ok(traceRows.every(r=>r.host==='meta'&&r.error===null),'Model proof failed');
 const current=readOutlineSnapshot(postId);assert.equal(current.revisionFingerprint,before.revisionFingerprint,'Meal changed during model calls');
 const plan={version:1,target,at:new Date().toISOString(),before,photoSHA256:sha(photo.bytes),width:photo.width,height:photo.height,
 regions:named.regions.map(r=>({...r,raster:Buffer.from(r.raster).toString('base64')})),...matchOutlineRegions(before.items,named.regions)};
 const content=JSON.stringify(plan);fs.writeFileSync(path.join(directory,'plan.private.json'),content,{mode:0o600,flag:'wx'});save(path.join(directory,'model-traces.private.json'),traceRows);
 console.log(JSON.stringify({mode,postId,target,planSHA256:sha(content),matches:plan.matches,unmatched:plan.unmatched,writes:0}));
}else{
 assert.equal(args.length,7);const[directory,flag,approved,mappingFlag,mappingFile,approvalFlag,mappingSHA]=args;assert.equal(flag,'--approve');assert.equal(mappingFlag,'--mapping');assert.equal(approvalFlag,'--approve-mapping');
 const content=fs.readFileSync(path.join(directory,'plan.private.json'),'utf8'),mappingText=fs.readFileSync(mappingFile,'utf8'),{plan,mapping}=readApprovedOutlineExecution(content,approved,mappingText,mappingSHA);assert.equal(plan.version,1);assert.deepEqual(plan.target,target);assert.ok(plannedIds.has(plan.before.postId)||process.env.MFA_TEST_DISPOSABLE==='1');
 const operationId=randomUUID(),operationFile=path.join(directory,'execute-'+operationId+'.private.json');
 const state={operationId,planSHA256:approved,mappingSHA256:mappingSHA,postId:plan.before.postId,maskPrefix:plan.before.ownerId+'/'+plan.before.postId+'/masks/'+operationId+'/',startedAt:new Date().toISOString(),phase:'before-upload'};
 save(operationFile,state);const record=(patch:object)=>{Object.assign(state,patch);fs.writeFileSync(operationFile,JSON.stringify(state,null,1),{mode:0o600});};
 const pending=await admin.from('jobs').select('id',{count:'exact',head:true}).eq('post_id',plan.before.postId).in('status',['queued','running']);assert.equal(pending.error,null);assert.equal(pending.count,0,'Wait for active meal jobs');
 const photo=await loadFirstPhoto(admin,plan.before.postId);assert.equal(sha(photo.bytes),plan.photoSHA256,'Photo changed');
 plan.regions=plan.regions.map((r:any)=>({...r,raster:new Uint8Array(Buffer.from(r.raster,'base64'))}));
 try{
 const result=await executeOutlinePlan(plan,mapping,{read:async()=>readOutlineSnapshot(plan.before.postId),
 upload:async regions=>{await uploadSelectedMasks(admin,regions,plan.width,plan.height,operationId);record({phase:'uploaded',paths:regions.map(r=>r.maskPath)});},
 commit:async(before,updates)=>{record({phase:'committing',updates});return commitOutlinePatches(before,updates);},
 cleanup:async paths=>{const{data,error}=await admin.rpc('referenced_rebuild_masks',{p_paths:paths});assert.equal(error,null);assert.ok(Array.isArray(data)&&data.every(p=>paths.includes(p)));const unused=paths.filter(p=>!data.includes(p));if(unused.length){const removed=await(await serviceWriteMediaStore(admin,true)).remove(unused);assert.equal(removed.error,null);}record({cleanup:{unreferencedRemoved:unused,retainedReferenced:data}});}});
 record({phase:'done',finishedAt:new Date().toISOString(),result});console.log(JSON.stringify({postId:plan.before.postId,changed:result.changed,foodUnchanged:result.before.foodFingerprint===result.after.foodFingerprint,operationFile}));
 }catch(error){
 const unknown=isOutlineCommitOutcomeUnknown(error);record({phase:unknown?'outcome-unknown':'needs-inspection',finishedAt:new Date().toISOString(),error:outlineErrorEvidence(error)});
 if(unknown){try{const observed=readOutlineSnapshot(plan.before.postId);record({observation:{at:new Date().toISOString(),referencedPaths:observed.items.map((i:any)=>i.mask_path).filter((p:string|null)=>p?.startsWith(state.maskPrefix)),note:'Read-only observation; no masks removed. Settle the original transaction before later cleanup.'}});}catch(observationError){record({observationError:outlineErrorEvidence(observationError)});}}
 throw error;}

}
