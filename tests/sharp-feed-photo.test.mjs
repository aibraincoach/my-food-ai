import * as dualWrite from '../src/lib/media/store/dual-write.ts';
import * as writeStore from '../src/lib/media/store/write-server.ts';
import * as photoLimits from '../src/lib/media/photo-limits.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import * as photoAccess from '../src/lib/media/photo-access.ts';
import * as mediaStore from '../src/lib/media/store/supabase-server.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import sharp from 'sharp';
import * as photo from '../src/lib/posts/feed-photo.ts';
import * as paths from '../src/lib/posts/stored-photo-paths.ts';
import {feedPhotoSrcSet} from '../src/lib/posts/feed-photo-url.ts';
const owner='11111111-1111-4111-8111-111111111111',post='22222222-2222-4222-8222-222222222222',media='33333333-3333-4333-8333-333333333333';
const path=`${owner}/${post}/0.jpg`;
const ownerToken='h.'+Buffer.from(JSON.stringify({sub:owner})).toString('base64url')+'.s';
const storedSource=ts.transpileModule(readFileSync(new URL('../src/lib/posts/stored-photo.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const compiled=ts.transpileModule(readFileSync(new URL('../src/app/api/media/feed/[owner]/[post]/[media]/[variant]/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function route({user={id:owner},row={storage_path:path,kind:'photo'},transform=photo.resizeSharpPhoto,sourceFetch=async()=>{throw Error('unavailable');}}={}){
 const calls={fetch:0,sign:0,select:0,signals:[]};
 const query={select(){calls.select++;return this;},eq(){return this;},async maybeSingle(){return {data:row,error:null};}};
 const makeDb=signal=>({auth:{async getSession(){return {data:{session:user?{access_token:ownerToken,user}:null}};}},from:()=>query,storage:{from:()=>({async upload(){return{error:null};},async createSignedUrl(){assert.equal(signal.aborted,false,'fallback signing uses a live deadline');calls.sign++;return {data:{signedUrl:'https://storage.example/storage/v1/object/sign/media/owned'}};}})}});
 const exports={};
 vm.runInNewContext(compiled,{exports,require(name){if(name==='next/server')return{after:()=>{}};if(name==='@/lib/cancellation')return cancellationModule;if(name==='@/lib/media/photo-access')return photoAccess;if(name==='@/lib/supabase/server')return {createClient:async signal=>{calls.signals.push(signal);return makeDb(signal);}};if(name==='@/lib/posts/stored-photo'){const mod={};vm.runInNewContext(storedSource,{exports:mod,require:n=>n==='@/lib/media/store/dual-write'?dualWrite:n==='@/lib/media/store/write-server'?writeStore:n==='@/lib/media/photo-limits'?photoLimits:n==='@/lib/cancellation'?cancellationModule:n==='@/lib/media/store/read-server'?{withR2Reads:async store=>store}:n==='@/lib/media/store/supabase-server'?mediaStore:n==='./feed-photo'?{...photo,resizeSharpPhoto:transform}:paths,Buffer,URL,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://storage.example',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'offline'}},fetch:async(url,init)=>url.pathname.endsWith('.webp')?new Response(null,{status:404}):sourceFetch(url,init)});return mod;}if(name==='@/lib/posts/feed-photo')return {...photo,resizeSharpPhoto:transform};throw Error(name);},Response,Request,URL,AbortSignal,Uint8Array,process:{env:{NEXT_PUBLIC_SUPABASE_URL:'https://storage.example',NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:'offline'}},fetch:async(...args)=>{calls.fetch++;return sourceFetch(...args);}});
 return {calls,get:(variant='sharp-v2-1600.webp',signal)=>exports.GET(new Request(`https://app.example/api/media/feed/${owner}/${post}/${media}/${variant}`,{signal}),{params:Promise.resolve({owner,post,media,variant})})};
}
test('density variants read the original and retain owner-scoped cache identities',async()=>{
 const source=await sharp({create:{width:1920,height:1440,channels:3,background:'#a44c32'}}).jpeg().toBuffer();
 for(const [variant,width,height] of [['sharp-v2-1080.webp',1080,810],['sharp-v2-1600.webp',1600,1200]]){
  const r=route({sourceFetch:async url=>{assert.equal(url.pathname,`/storage/v1/object/authenticated/media/${path}`);return new Response(source);}}),response=await r.get(variant);
  assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/webp');assert.equal(response.headers.get('cache-control'),'private, max-age=31536000, immutable');assert.equal(response.headers.get('etag'),`"${media}-${variant}"`);
  const metadata=await sharp(Buffer.from(await response.arrayBuffer())).metadata();assert.equal(metadata.width,width);assert.equal(metadata.height,height);
 }
});
test('invalid variants and unowned photos perform no storage access',async()=>{
 for(const [options,variant,status] of [[{},'v2-999.webp',404],[{},'toString',404],[{user:null},'sharp-v2-1600.webp',401],[{user:{id:post}},'sharp-v2-1600.webp',404],[{row:{storage_path:`${owner}/${post}/../x.jpg`,kind:'photo'}},'sharp-v2-1600.webp',404]]){
  const r=route(options);assert.equal((await r.get(variant)).status,status);assert.equal(r.calls.fetch,0);assert.equal(r.calls.sign,0);
 }
});
test('resize, download and abort failures never redirect or cache alternate bytes',async()=>{
 const source=await sharp({create:{width:16,height:16,channels:3,background:'#fff'}}).jpeg().toBuffer();
 for(const mode of ['resize','download','abort-reject','abort-resolve']){
  const controller=new AbortController();
  const r=route({sourceFetch:async()=>{if(mode==='download')throw Error('download');return new Response(source);},transform:async()=>{if(mode.startsWith('abort')){controller.abort();await new Promise(resolve=>setTimeout(resolve,10));if(mode==='abort-resolve')return source;}throw Error('resize');}});
  const response=await r.get('sharp-v2-1600.webp',controller.signal);
  assert.equal(response.status,503,mode);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('location'),null);assert.equal(response.headers.get('etag'),null);assert.equal(r.calls.sign,0);assert.equal(r.calls.signals.length,1);
 }
});
test('only current shared URLs select the same public and private width candidates',()=>{
 const base='/api/media/feed/a/b/c/';
 for(const old of ['v1.webp','v2.webp','v2-1040.webp','v2-1560.webp'])assert.equal(feedPhotoSrcSet(base+old),undefined);
 assert.equal(feedPhotoSrcSet(base+'sharp-v2-1080.webp'),[640,1080,1200,1600].map(w=>`${base}sharp-v2-${w}.webp ${w}w`).join(', '));
 assert.equal(feedPhotoSrcSet('https://x/y.jpg'),undefined);
});

test('the soft first frame is 320 wide and existing sharp widths keep their exact bytes',async()=>{const source=await sharp({create:{width:1280,height:854,channels:3,background:'#a44c32'}}).jpeg().toBuffer();const small=await photo.resizeSharpPhoto(source,320);assert.equal((await sharp(small).metadata()).width,320);for(const width of [640,1080,1200,1600]){const expected=await sharp(source,{limitInputPixels:16_777_216,failOn:'error'}).timeout({seconds:3}).rotate().resize({width,withoutEnlargement:true}).toColourspace('srgb').webp({quality:85,effort:4}).toBuffer();assert.deepEqual(await photo.resizeSharpPhoto(source,width),expected);}});
