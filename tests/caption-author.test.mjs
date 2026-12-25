import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../src/components/'+path,import.meta.url),'utf8');
// The drawn result is checked in tests/browser/caption-author.mjs.
test('every place that draws a meal names its author, so a caption never falls back to the reader',()=>{
 const detail=read('PostDetail.tsx');
 assert.match(detail,/const author=\{userId:detail\.post\.user_id,/);
 assert.match(detail,/<OutlineOverlay [^>]*author=\{author\}/);assert.match(detail,/<PostDetailHeader [^>]*author=\{author\}/);
 assert.match(read('OutlineOverlay.tsx'),/usePostHandle\(providedHandle,author\)/);
 for(const file of ['PostOpenFrame.tsx','OutlineOverlay.tsx','PostDetailHeader.tsx','PostCard.tsx'])
  for(const [call,args] of read(file).matchAll(/usePostHandle\(((?:[^()]|\([^()]*\))*)\)/g))assert.match(args,/,/,`${file}: ${call} names the author`);
});
