import {resizeSharpPhoto} from '../src/lib/posts/feed-photo.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {createHash} from 'node:crypto';
import {buildPhotoVariants,photoVariantPath,photoVariantSourceWidth,validatePhotoVariant} from '../src/lib/media/photo-variants.ts';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

test('portrait derivatives cover horizontal screen width after EXIF rotation and strip metadata',async()=>{
  const original=await sharp({create:{width:2400,height:1600,channels:3,background:'#a44c32'}}).jpeg().withMetadata({orientation:6}).toBuffer();
  const before=sha(original), variants=await buildPhotoVariants(original);
  assert.deepEqual(variants.map(v=>[v.targetWidth,v.width,v.height]),[[320,320,480],[640,640,960],[1080,1080,1620],[1200,1200,1800],[1600,1600,2400]]);
  for(const variant of variants){const metadata=await sharp(variant.bytes).metadata();assert.equal(metadata.format,'webp');assert.equal(metadata.orientation,undefined);assert.equal(metadata.exif,undefined);assert.equal(variant.sha256,sha(variant.bytes));assert.equal(metadata.width,variant.width);}
  assert.equal(sha(original),before,'original bytes remain unchanged');
});
test('landscape derivatives preserve the frame and small originals are never enlarged',async()=>{
  for(const [width,height] of [[2400,1600],[100,200]]){
    const original=await sharp({create:{width,height,channels:3,background:'#4a667b'}}).jpeg().toBuffer();
    const variants=await buildPhotoVariants(original);
    for(const variant of variants){assert.equal(variant.width,Math.min(width,variant.targetWidth));assert.ok(Math.abs(variant.height/variant.width-height/width)<0.005);assert.ok(variant.bytes.length>0);}
  }
});
test('derivative keys are versioned and refuse traversal, foreign file shapes and unsupported widths',()=>{
  assert.equal(photoVariantPath('alice/post/0.jpg',1600),'alice/post/0.sharp-v2-1600.webp');
  for(const path of ['alice/post/../0.jpg','alice/post/%2f0.jpg','/alice/0.jpg','alice/post/0.png','alice//0.jpg'])assert.throws(()=>photoVariantPath(path,640));
  assert.throws(()=>photoVariantPath('alice/post/0.jpg',1290));
});
test('invalid and oversized originals fail without producing a derivative',async()=>{
  for(const bytes of [new Uint8Array(),new Uint8Array([1,2,3]),new Uint8Array([255,216,255,0]),new Uint8Array(20*1024*1024+1)])await assert.rejects(buildPhotoVariants(bytes));
});


test('a tiny JPEG claiming huge pixel dimensions is refused before decoding',async()=>{
  const jpeg=await sharp({create:{width:10,height:10,channels:3,background:'#777'}}).jpeg().toBuffer();
  const sof=jpeg.indexOf(Buffer.from([255,192]));assert.ok(sof>0);jpeg.writeUInt16BE(10000,sof+5);jpeg.writeUInt16BE(10000,sof+7);
  assert.ok(jpeg.length<1000);await assert.rejects(buildPhotoVariants(jpeg),/pixel limit/i);
});
test('CMYK originals produce plain sRGB and repeated encoding is byte-stable in this process',async()=>{
  const original=await sharp({create:{width:400,height:300,channels:3,background:'#c43b81'}}).toColourspace('cmyk').jpeg().toBuffer();
  assert.equal((await sharp(original).metadata()).space,'cmyk');
  const first=await buildPhotoVariants(original),second=await buildPhotoVariants(original);
  for(let i=0;i<first.length;i++){assert.equal((await sharp(first[i].bytes).metadata()).space,'srgb');assert.deepEqual(first[i].bytes,second[i].bytes);}
});

test('authoritative primary copies must be complete WebP at the rotated target width',async()=>{
 const original=await sharp({create:{width:120,height:80,channels:3,background:'#777'}}).jpeg().withMetadata({orientation:6}).toBuffer();
 const width=await photoVariantSourceWidth(original);assert.equal(width,80);
 const [copy]=await buildPhotoVariants(original);await validatePhotoVariant(copy.bytes,320,width);
 await assert.rejects(validatePhotoVariant(copy.bytes.subarray(0,-1),320,width),/incomplete/);
 await assert.rejects(validatePhotoVariant(copy.bytes,320,70),/wrong dimensions/);
});

test('worker and stored-reader encoders produce identical bytes for every shared portrait width',async()=>{const original=await sharp({create:{width:1200,height:800,channels:3,background:'#531a62'}}).jpeg().withMetadata({orientation:6}).toBuffer();const variants=await buildPhotoVariants(original);assert.deepEqual(variants.map(v=>v.targetWidth),[320,640,1080,1200,1600]);for(const variant of variants)assert.deepEqual(await resizeSharpPhoto(original,variant.targetWidth),variant.bytes);});
