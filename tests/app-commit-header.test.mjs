import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {unstable_getResponseFromNextConfig} from 'next/experimental/testing/server';
const require=createRequire(import.meta.url),configPath=require.resolve('../next.config.ts');

test('actual Next config marks every route with the build commit, with local fallback',async()=>{
 const before=process.env.VERCEL_GIT_COMMIT_SHA,sha='a'.repeat(40);
 try{
  for(const buildCommit of [sha,undefined]){
   if(buildCommit===undefined)delete process.env.VERCEL_GIT_COMMIT_SHA;else process.env.VERCEL_GIT_COMMIT_SHA=buildCommit;
   delete require.cache[configPath];
   const config=require(configPath).default;
   // headers are bound to the build config, even if a later process value differs.
   process.env.VERCEL_GIT_COMMIT_SHA='b'.repeat(40);
   for(const pathname of ['/','/ja','/api/posts/example','/p/example.webp','/_next/static/chunk.js','/missing/page']){
    const response=await unstable_getResponseFromNextConfig({url:'https://example.test'+pathname,nextConfig:config});
    assert.equal(response.headers.get('x-app-commit'),buildCommit??'local',pathname);
   }
  }
 }finally{
  delete require.cache[configPath];
  if(before===undefined)delete process.env.VERCEL_GIT_COMMIT_SHA;else process.env.VERCEL_GIT_COMMIT_SHA=before;
 }
});
