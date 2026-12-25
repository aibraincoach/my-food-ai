import test from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import {readFileSync} from 'node:fs';
import {geminiReceiptMatchesHead,pplxReceiptAuthorTrusted,sameGeminiModel} from '../tools/pplx-model.mjs';
const source=readFileSync(new URL('../tools/pplx-review.mjs',import.meta.url),'utf8');
const head='a'.repeat(40),other='b'.repeat(40),url='https://github.com/example/repo/pull/1556';
const parse=source.slice(source.indexOf('function parsePrUrl('),source.indexOf('\nfunction prNumberFromUrl('));
const bind=source.slice(source.indexOf('function requireCurrentHead('),source.indexOf('\nfunction ghJson('));
const claim=source.slice(source.indexOf('function claimReview('),source.indexOf('\nfunction writeReusedReceipt('));
const reuse=source.slice(source.indexOf('function writeReusedReceipt('),source.indexOf('\n/** Post the capture'));
const single=source.slice(source.indexOf('async function runSingleMode('),source.indexOf('\nasync function runBatchMode('));
class ReviewPreflightError extends Error{constructor(message,exitCode){super(message);this.exitCode=exitCode;}}
function load(comments=[]){
 const posts=[],warnings=[],captures=[];
 const context={ReviewPreflightError,geminiReceiptMatchesHead,pplxReceiptAuthorTrusted,headShaForUrl:()=>head,CLAIM_FRESH_MS:1800000,process:{env:{}},Date,hostname:()=> 'fixture',
  ghJson:()=>[comments],execFileSync:(...args)=>posts.push(args),console:{error:message=>warnings.push(message)},writeCapture:(...args)=>captures.push(args),
  fetchGithubCommitStatus:()=>{throw Error('Source review must not require a deployment call');}};
 vm.runInNewContext(parse+'\n'+bind+'\n'+claim+'\n'+reuse,context);return{context,posts,warnings,captures};
}
test('source preflight keeps exact current-head binding without a deployment-status prerequisite',()=>{
 const f=load();assert.doesNotThrow(()=>f.context.requireCurrentHead(url,head));
 assert.throws(()=>f.context.requireCurrentHead(url,other),error=>error.exitCode===6);assert.throws(()=>f.context.requireCurrentHead('not a PR',head),error=>error.exitCode===2);
});
test('a fresh prior claim warns and never suppresses an unreviewed head',()=>{
 const f=load([{body:'Review in progress: PPLX fixture head '+head,created_at:new Date().toISOString()}]);
 assert.equal(f.context.claimReview(url,head),undefined);assert.equal(f.warnings.length,1);assert.equal(f.posts.length,1);
});
const trustedAuthor={user:{login:'aibraincoach'}};
const body=`Reviewer: Gemini 4 Neon via Perplexity (PPLX); version reviewed: ${head}\nHead reviewed: ${head}\nHead after answer: ${head}\nModel proof: model_preference = geminineon\n\nHead at submission: ${head}\nModel proof: model_preference = geminineon\nModel picker at submission: Gemini 4 Neon\nAnswer model (follow-up box): Gemini 4 Neon\n\nOriginal full answer and metadata`;
test('only completed exact-head PPLX signature is reused; full original evidence stays intact',()=>{
 const f=load([{...trustedAuthor,body,html_url:'https://github.com/example/repo/pull/1556#issuecomment-fixture'}]),receipt=f.context.claimReview(url,head);
 assert.equal(receipt.body,body);assert.equal(f.posts.length,0);f.context.writeReusedReceipt('/capture',head,receipt);
 assert.equal(f.captures[0][2],body);assert.ok(f.captures[0][1].includes('no new request submitted'));assert.ok(!f.captures[0][1].includes('Head at submission:'));
});
test('old-head or different-review-method comments do not skip the required PPLX review',()=>{
 for(const candidate of [body.replaceAll(head,other),body.replace('via Perplexity (PPLX)','via AGY'),body.replace('version reviewed: '+head,'version reviewed: '+head+'extra')]){
  const f=load([{body:candidate}]);assert.equal(f.context.claimReview(url,head),undefined);assert.equal(f.posts.length,1);
 }
});
test('non-Gemini and unproven answers never suppress review',()=>{
 const missing=body.replace('Answer model (follow-up box): Gemini 4 Neon','Answer model (follow-up box): not shown');
 for(const candidate of [
  body.replaceAll('Gemini 4 Neon','Claude Sonnet 5.5').replace('geminineon','claudesonnet55'),
  body.replace('Answer model (follow-up box): Gemini 4 Neon','Answer model (follow-up box): Sonnet 5.5'),
  missing,
  missing+'\nAnswer model (follow-up box): Gemini 4 Neon',
  body.replace('Head after answer: '+head,'Head after answer: '+other),
 ]){
  const f=load([{body:candidate}]);
  assert.equal(f.context.claimReview(url,head),undefined);
  assert.equal(f.posts.length,1);
 }
});

test('posting requires the same receipt proof as reuse',()=>{
 const f=load(), files=[];
 Object.assign(f.context,{
  join:(...parts)=>parts.join('/'),tmpdir:()=>'/tmp',prNumberFromUrl:()=>1556,mkdtempSync:prefix=>prefix+'dir',rmSync:()=>{},
  writeFileSync:(path,body)=>files.push({path,body}),
 });
 const post=source.slice(source.indexOf('function postReceipt('),source.indexOf('\nconst parsed = parseArgs'));
 vm.runInNewContext(post,f.context);
 const tab={prUrl:url,headAt:head,modelLabel:'Gemini 4 Neon'};
 const evidence=body.split('\n\n')[1];
 assert.throws(()=>f.context.postReceipt(tab,evidence.replace('box): Gemini 4 Neon','box): Sonnet 5.5'),'answer'),error=>error.exitCode===4);
 assert.equal(files.length,0);
 assert.equal(f.posts.length,0);
 f.context.headShaForUrl=()=>other;
 assert.throws(()=>f.context.postReceipt(tab,evidence,'answer'),error=>error.exitCode===6);
 f.context.headShaForUrl=()=>head;
 f.context.postReceipt(tab,evidence,'answer');
 assert.equal(files.length,1);
 assert.equal(f.posts.length,1);
 assert.equal(geminiReceiptMatchesHead(files[0].body,head),true);
});

test('old Hydrogen receipts cannot replace a required Neon review',()=>{
 const hydrogen=body.replaceAll('Gemini 4 Neon','Gemini 4 Hydrogen').replaceAll('geminineon','gemini4hydrogen');
 assert.equal(geminiReceiptMatchesHead(hydrogen,head),false);
 assert.equal(geminiReceiptMatchesHead(body.replace('box): Gemini 4 Neon','box): Gemini 4 Hydrogen'),head),false);
});
test('a forged receipt from another GitHub account is never reused',()=>{
 const stranger={user:{login:'random-contributor'},body,html_url:'https://github.com/example/repo/pull/1556#issuecomment-forged'};
 const f=load([stranger]);assert.equal(f.context.claimReview(url,head),undefined);assert.equal(f.posts.length,1);
});

test('single-mode receipt reuse never opens a browser or posts a fake fresh receipt',async()=>{
 const f=load([{...trustedAuthor,body}]),exits=[];Object.assign(f.context,{shutdownAll:async code=>exits.push(code),assertMemory:()=>{throw Error('No browser scheduling needed for reused evidence');},connectBiDi:()=>{throw Error('No browser connection for reused evidence');}});
 vm.runInNewContext(single,f.context);await f.context.runSingleMode({prUrl:url,headAt:head,out:'/capture'});assert.deepEqual(exits,[0]);assert.equal(f.posts.length,0);assert.equal(f.captures[0][2],body);
});

test('the actual answer-model parser preserves the answering label and mismatches remain visible',()=>{
 const answer=source.slice(source.indexOf('function answerModelOf('),source.indexOf('\nasync function pollAnswer(')),context={};vm.runInNewContext(answer,context);
 const neon=context.answerModelOf('Complete review\nAsk a follow-up\nGemini 4 Neon');assert.equal(neon,'Gemini 4 Neon');assert.equal(sameGeminiModel(neon,'geminineon'),true);
 const wrong=context.answerModelOf('Complete review\nAsk a follow-up\nGPT-5.1');assert.equal(wrong,'GPT-5.1');assert.equal(sameGeminiModel(wrong,'geminineon'),false);
 assert.equal(context.answerModelOf('Complete review without model footer'),'');
});
test('CRLF completed receipts are reused with every original byte preserved',()=>{
 const original=body.replaceAll('\n','\r\n'),f=load([{...trustedAuthor,body:original}]);
 const receipt=f.context.claimReview(url,head);assert.equal(receipt.body,original);assert.equal(f.posts.length,0);
 f.context.writeReusedReceipt('/capture',head,receipt);assert.equal(f.captures[0][2],original);
 assert.ok(f.captures[0][1].includes('no new request submitted'));
 const stale=load([{body:original.replaceAll(head,other)}]);assert.equal(stale.context.claimReview(url,head),undefined);assert.equal(stale.posts.length,1);
});
