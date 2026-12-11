import test from 'node:test';
import assert from 'node:assert/strict';
import {adminPageResponseFacts as facts,adminPageAuditDelta as delta} from './fixtures/admin-http-response-facts.mjs';
const base='http://127.0.0.1:64660',path='/admin/people/synthetic-id';
const response=(location,status=307)=>({status,headers:{get:key=>key==='location'?location:null}});
test('diagnostic classifies finite redirect paths without exposing query or identifiers',()=>{
 for(const [target,code,rscPresent] of [[path+'?_rsc=PRIVATE','SAME_ORIGIN_SAME_PATH',true],[path+'?secret=PRIVATE','SAME_ORIGIN_SAME_PATH',false],['/welcome?session=PRIVATE','SAME_ORIGIN_OTHER_PATH',null],['https://private.invalid/PRIVATE','OTHER_ORIGIN',null],['http://[','UNKNOWN',null],['x'.repeat(2049),'UNKNOWN',null]]){
  const result=facts(response(target),base,path);assert.deepEqual(result,{case:'ADMIN_PERSON_RSC_PREFETCH',status:307,redirect:code,rscPresent});assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 }
});
test('diagnostic never reads body, session or unrelated headers; no location and invalid status remain bounded',()=>{
 const seen=[];const result=facts({status:200,headers:{get:key=>{seen.push(key);return null;}},get body(){throw Error('BODY_READ');},get cookies(){throw Error('SESSION_READ');}},base,path);
 assert.deepEqual(result,{case:'ADMIN_PERSON_RSC_PREFETCH',status:200,redirect:'NONE',rscPresent:null});assert.deepEqual(seen,['location']);assert.equal(facts(response(null,900),base,path).status,null);
});

test('failure audit facts reveal only zero, one, other or unavailable and reject lossy counts',()=>{
 assert.equal(delta('42',42),'ZERO');assert.equal(delta('43',42),'ONE');assert.equal(delta('44',42),'OTHER');assert.equal(delta('41',42),'OTHER');
 for(const raw of ['','NaN','42tail','9007199254740992',null])assert.equal(delta(raw,42),'UNAVAILABLE');
 assert.equal(delta('42',NaN),'UNAVAILABLE');assert.equal(delta('42',-1),'UNAVAILABLE');
});
