import test from 'node:test';
import assert from 'node:assert/strict';
import cleanupModule from '../src/lib/worker/jobs/media_cleanup.ts';
const cleanup=typeof cleanupModule==='function'?cleanupModule:cleanupModule.default;
for(const ownership of [true,false,undefined])test('staging sweep accepts claim metadata '+ownership,async()=>{
 const prior=process.env.MEDIA_WRITE_MODE;process.env.MEDIA_WRITE_MODE='dual';
 try{await cleanup({}, {post_id:null,payload:{r2_primary_sweep:true,...(ownership===undefined?{}:{post_ownership:ownership})}});}
 finally{if(prior===undefined)delete process.env.MEDIA_WRITE_MODE;else process.env.MEDIA_WRITE_MODE=prior;}
});
for(const payload of [{r2_primary_sweep:true,post_ownership:'true'},{r2_primary_sweep:true,paths:[]},{r2_primary_sweep:false,post_ownership:true}])test('staging sweep refuses malformed or extra fields '+JSON.stringify(payload),async()=>{
 await assert.rejects(cleanup({}, {post_id:null,payload}),/Invalid primary staging sweep/);
});
test('staging sweep refuses a meal-bound job',async()=>await assert.rejects(cleanup({}, {post_id:'foreign-meal',payload:{r2_primary_sweep:true,post_ownership:true}}),/Invalid primary staging sweep/));
