import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {photoInputDigest,screenedPhotoSource} from '../src/lib/moderation/screened-photo.ts';
import {resizeSharpPhoto} from '../src/lib/posts/feed-photo.ts';
const generation='10000000-0000-4000-8000-000000000001';

test('a derivative uses an owned copy of the exact screened JPEG, not a later mutable buffer',async()=>{
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#75a934'}}).jpeg().toBuffer();
 const expected={generation,sha256:createHash('sha256').update(source).digest('hex')};
 assert.equal(photoInputDigest(source),expected.sha256);
 const checked=screenedPhotoSource(source,expected),original=Buffer.from(source);
 source.fill(0); // A concurrent caller cannot mutate the already checked buffer.
 assert.deepEqual(checked,original);
 assert.deepEqual(await resizeSharpPhoto(checked,320),await resizeSharpPhoto(original,320));
 assert.throws(()=>screenedPhotoSource(source,expected),/differs/);
});

test('same length replacement, missing digest and invalid generation cannot certify input',()=>{
 const screened=Uint8Array.of(1,2,3),other=Uint8Array.of(3,2,1),sha256=photoInputDigest(screened);
 assert.throws(()=>screenedPhotoSource(other,{generation,sha256}),/differs/);
 for(const expected of [{generation,sha256:''},{generation,sha256:'x'.repeat(64)},{generation:'',sha256}])assert.throws(()=>screenedPhotoSource(screened,expected),/identity/);
});
