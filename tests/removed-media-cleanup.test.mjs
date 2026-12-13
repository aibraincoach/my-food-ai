// Run: node --import tsx --test tests/removed-media-cleanup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {createRequire} from 'node:module';
const cleanup=createRequire(import.meta.url)('../src/lib/worker/jobs/media_cleanup.ts').default;
const owner='10000000-0000-4000-8000-000000000001',post='20000000-0000-4000-8000-000000000001',media='30000000-0000-4000-8000-000000000001';
const sizes=[320,640,1040,1080,1200,1560,1600];
const paths=[`${owner}/${post}/3.jpg`,`${owner}/${post}/3.feed.jpg`];
function fixture(claimed=[],rebuilt=true,referenced=[],list=[]){const calls=[];const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{const url=new URL(input);calls.push({path:url.pathname,query:url.searchParams,body:init?.body});if(url.pathname.endsWith('/post_media'))return Response.json(claimed);if(url.pathname.endsWith('/jobs'))return Response.json(rebuilt?[{id:'rebuilt'}]:[]);if(url.pathname.endsWith('/rpc/referenced_rebuild_masks'))return Response.json(referenced);if(url.pathname.endsWith('/list/media'))return Response.json(typeof list==='function'?list(JSON.parse(init.body).prefix):list);if(url.pathname.endsWith('/object/media'))return Response.json([]);throw Error(`Unexpected cleanup request ${url.pathname}`);}}});return {db,calls};}
const job=(overrides={})=>({id:'job',post_id:null,payload:{owner_id:owner,deleted_post_id:post,removed_media_id:media,exact:true,paths,...overrides}});
for (const version of ['', 'photos/40000000-0000-4000-8000-000000000001/']) {
 test(`removed-photo cleanup deletes only its ${version?'versioned':'legacy'} pair and derivatives`,async()=>{
  const pair=[`${owner}/${post}/${version}3.jpg`,`${owner}/${post}/${version}3.feed.jpg`];
  const {db,calls}=fixture();await cleanup(db,job({paths:pair}));
  assert.equal(calls.length,2);
  assert.ok(calls[0].query.get('or').includes(`id.eq.${media}`));
  assert.deepEqual(JSON.parse(calls[1].body).prefixes,[...pair,
   ...[320,640,1080,1200,1600].map(w=>pair[0].replace('.jpg',`.sharp-v2-${w}.webp`)),
   ...sizes.map(w=>pair[0].replace('.jpg',`.sharp-v1-${w}.webp`))]);
 });
}
test('a path claimed by another media row is never deleted',async()=>{
 const {db,calls}=fixture([{id:'new-claim'}]);await cleanup(db,job());assert.equal(calls.length,1);
});
test('foreign, mismatched and traversal paths fail before storage access',async()=>{
 for(const bad of [[paths[0],`${owner}/${post}/4.feed.jpg`],[paths[0],`victim/${post}/3.feed.jpg`],[paths[0],`${owner}/${post}/../3.feed.jpg`]]){
  const {db,calls}=fixture();await assert.rejects(cleanup(db,job({paths:bad})));assert.equal(calls.length,0);
 }
});

test('removed first food photo includes only its validated snapshotted masks',async()=>{
 const masks=[`${owner}/${post}/masks/0.png`,`${owner}/${post}/masks/40000000-0000-4000-8000-000000000001/2.png`];
 const {db,calls}=fixture();await cleanup(db,job({mask_paths:masks}));assert.deepEqual(JSON.parse(calls[4].body).prefixes,masks);
 for(const bad of [`victim/${post}/masks/0.png`,`${owner}/${post}/masks/../0.png`,`${owner}/${post}/other.jpg`]){const f=fixture();await assert.rejects(cleanup(f.db,job({mask_paths:[bad]})));assert.equal(f.calls.length,1,'validate before storage deletion');}
});

test('snapshotted masks survive until a removal rebuild has committed',async()=>{
 const masks=[`${owner}/${post}/masks/0.png`],{db,calls}=fixture([],false);
 await assert.rejects(cleanup(db,job({mask_paths:masks})),error=>error.status===503);
 assert.equal(calls.filter(call=>call.path.endsWith('/object/media')).length,1,'only original/feed/width files deleted while waiting');
 assert.ok(!JSON.parse(calls[1].body).prefixes.includes(masks[0]));
});


test('mask retirement deletes only paths absent from the committed reference check', async()=>{
 const referenced=`${owner}/${post}/masks/0.png`,unused=`${owner}/${post}/masks/1.png`;
 const {db,calls}=fixture([],true,[referenced]);
 await cleanup(db,job({retire_mask_paths:[referenced,unused]}));
 assert.deepEqual(JSON.parse(calls[0].body).p_paths,[referenced,unused]);
 assert.deepEqual(JSON.parse(calls[1].body).prefixes,[unused]);
});

test('terminal cleanup lists only the failed rebuild’s own mask prefix', async()=>{
 const failed='40000000-0000-4000-8000-000000000001';
 const prefix=`${owner}/${post}/masks/${failed}`;
 const {db,calls}=fixture([],true,[`${prefix}/1.png`],[{id:'object-1',name:'0.png'},{id:'object-2',name:'1.png'},{id:'other',name:'notes.txt'}]);
 await cleanup(db,job({rebuild_mask_job_id:failed}));
 assert.equal(JSON.parse(calls[0].body).prefix,prefix);
 assert.deepEqual(JSON.parse(calls[1].body).p_paths,[`${prefix}/0.png`,`${prefix}/1.png`]);
 assert.deepEqual(JSON.parse(calls[2].body).prefixes,[`${prefix}/0.png`]);
});


test('a successful retry retires abandoned generations and keeps the committed winner', async()=>{
 const rebuild='40000000-0000-4000-8000-000000000001';
 const earlier='50000000-0000-4000-8000-000000000001',winner='50000000-0000-4000-8000-000000000002';
 const prefix=`${owner}/${post}/masks/${rebuild}`;
 const previous=`${owner}/${post}/masks/0.png`;
 const {db,calls}=fixture([],true,[`${prefix}/${winner}/0.png`],directory=>directory===prefix
   ? [{id:null,name:earlier},{id:null,name:winner}]
   : [{id:'object',name:'0.png'}]);
 await cleanup(db,job({retire_mask_paths:[previous],rebuild_mask_job_id:rebuild}));
 const deleted=calls.find(call=>call.path.endsWith('/object/media'));
 assert.deepEqual(JSON.parse(deleted.body).prefixes,[previous,`${prefix}/${earlier}/0.png`]);
});
