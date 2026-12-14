import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as mediaTypes from '../src/lib/media/store/types.ts';
import {abortSignals} from '../src/lib/cancellation.ts';
import {MAX_ORIGINAL_PHOTO_BYTES} from '../src/lib/media/photo-limits.ts';
import {deletedThumbnailPath} from '../src/lib/posts/deleted.ts';
import {isUuid} from '../src/lib/posts/items.ts';

const owner = 'a0000000-0000-4000-8000-000000000001';
const post = 'a0000000-0000-4000-8000-000000000002';
const item = 'a0000000-0000-4000-8000-000000000003';
const mask = `${owner}/${post}/masks/${item}/0.png`;
const versioned = `${owner}/${post}/0.${item}.jpg`;

for (const [kind, route, type, storagePath] of [
  ['mask', 'mask/[post]/[item]', 'image/png', mask],
  ['preview', 'deleted-preview/[post]', 'image/jpeg', deletedThumbnailPath(versioned)],
]) {
  const file = new URL(`../src/app/api/media/${route}/route.ts`, import.meta.url);
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText;
  function fixture({enabled=true, signedIn=true, owned=true, missing=false}={}) {
    const reads = [];
    const db = {
      auth:{getUser:async()=>({data:{user:signedIn?{id:owner}:null}})},
      from(table) {
        const filters = {};
        return {
          select(){return this;},
          eq(field, value){filters[field]=value;return this;},
          is(field, value){filters[field]=value;return this;},
          async maybeSingle(){
            if(table==='posts'){
              assert.deepEqual(filters,{id:post,user_id:owner,deleted_at:null});
              return {data:owned?{id:post}:null};
            }
            assert.equal(table,'current_post_items');
            assert.deepEqual(filters,{id:item,post_id:post});
            return {data:{mask_path:mask}};
          },
        };
      },
      rpc(name, args){
        assert.equal(name,'list_deleted_posts');
        assert.equal(args.p_user_id,owner);
        return {
          select(field){assert.equal(field,'thumbnail_path');return this;},
          eq(field, id){assert.equal(field,'id');assert.equal(id,post);return this;},
          async maybeSingle(){return {data:owned?{thumbnail_path:versioned}:null};},
        };
      },
    };
    const modules = {
      '@/lib/cancellation':{abortSignals},
      '@/lib/media/photo-limits':{MAX_ORIGINAL_PHOTO_BYTES},
      '@/lib/posts/deleted':{deletedThumbnailPath},
      '@/lib/posts/items':{isUuid},
      '@/lib/supabase/server':{createClient:async()=>db},
      '@/lib/media/store/read-mode':{mediaReadsUseR2:()=>enabled},
      '@/lib/media/store/types':mediaTypes,
      '@/lib/media/store/read-server':{
        ownerMediaReader:async (actualDb, id)=>({get:async (path, options)=>{
          assert.equal(actualDb,db);
          assert.equal(id,owner);
          assert.equal(options.maxBytes,MAX_ORIGINAL_PHOTO_BYTES);
          assert.ok(options.signal);
          reads.push(path);
          return missing?{error:{kind:'missing'}}:{data:new Response('test bytes')};
        }}),
      },
    };
    const exports = {};
    vm.runInNewContext(compiled,{exports,require:name=>modules[name],Response,URL});
    return {
      reads,
      request:(query='')=>exports.GET(new Request('https://app.test/'+query),{params:Promise.resolve({post,item})}),
    };
  }
  test(`owner ${kind} reads only the stored path through the selected backend`,async()=>{
    const target=fixture();
    const response=await target.request();
    assert.equal(response.status,200);
    assert.equal(response.headers.get('content-type'),type);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(await response.text(),'test bytes');
    assert.deepEqual(target.reads,[storagePath]);
  });
  test(`owner ${kind} rejects signed-out, cross-owner and caller-supplied paths before storage`, async()=>{
    for(const [options,query,status] of [
      [{signedIn:false},'',401],
      [{owned:false},'',404],
      [{},'?path=other',404],
      [{enabled:false},'',404],
    ]){
      const target=fixture(options);
      assert.equal((await target.request(query)).status,status);
      assert.deepEqual(target.reads,[]);
    }
    assert.equal((await fixture({missing:true}).request()).status,404);
  });
}
