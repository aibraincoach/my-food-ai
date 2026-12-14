// #1744 (Perplexity 47c973f5): shared post readers learn the media read mode
// from an env-only module, never from server-only code; the photo reader calls
// the store as a method.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mediaReadsUseR2} from '../src/lib/media/store/read-mode.ts';
const src=f=>readFileSync(new URL('../src/'+f,import.meta.url),'utf8');
test('read mode: supabase by default, r2 when set, anything else throws',()=>{
  const before=process.env.MEDIA_READ_MODE;
  try{
    delete process.env.MEDIA_READ_MODE;assert.equal(mediaReadsUseR2(),false);
    process.env.MEDIA_READ_MODE='r2';assert.equal(mediaReadsUseR2(),true);
    process.env.MEDIA_READ_MODE='R2';assert.throws(mediaReadsUseR2,/Invalid media read mode/);
  }finally{if(before===undefined)delete process.env.MEDIA_READ_MODE;else process.env.MEDIA_READ_MODE=before;}
});
test('shared post readers import the env-only read mode, and it imports nothing',()=>{
  assert.doesNotMatch(src('lib/media/store/read-mode.ts'),/^import /m);
  for(const f of ['lib/posts/deleted.ts','lib/posts/items.ts','lib/posts/stored-photo.ts']){
    assert.match(src(f),/from '@\/lib\/media\/store\/read-mode'/,f);
    assert.doesNotMatch(src(f),/^import .*'@\/lib\/media\/store\/read-server'/m,f);
  }
  assert.doesNotMatch(src('lib/posts/stored-photo.ts'),/MEDIA_READ_MODE/,'one parse of the mode');
});
test('the Supabase photo reader keeps the store as its receiver',()=>{
  assert.match(src('lib/posts/stored-photo.ts'),/: \(object, options\) => store\.get\(object, options\);/);
});
