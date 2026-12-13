import test from 'node:test';
import assert from 'node:assert/strict';
import {adminPageResponseFacts as facts,adminPageAuditDelta as delta} from './fixtures/admin-http-response-facts.mjs';
const base='http://127.0.0.1:64660',path='/admin/people/synthetic-id';
const response=(location,status=307,type=null)=>({status,headers:{get:key=>key==='location'?location:key==='content-type'?type:null}});
test('diagnostic classifies finite redirect paths without exposing query or identifiers',()=>{
 for(const [target,code,rscPresent] of [[path+'?_rsc=PRIVATE','SAME_ORIGIN_SAME_PATH',true],[path+'?secret=PRIVATE','SAME_ORIGIN_SAME_PATH',false],['/welcome?session=PRIVATE','SAME_ORIGIN_OTHER_PATH',null],['https://private.invalid/PRIVATE','OTHER_ORIGIN',null],['http://[','UNKNOWN',null],['x'.repeat(2049),'UNKNOWN',null]]){
  const result=facts(response(target),base,path);assert.deepEqual(result,{case:'ADMIN_PERSON_RSC_PREFETCH',status:307,redirect:code,rscPresent,contentType:'ABSENT'});assert.equal(JSON.stringify(result).includes('PRIVATE'),false);
 }
});
test('diagnostic never reads body, session or unrelated headers; no location and invalid status remain bounded',()=>{
 const seen=[];const result=facts({status:200,headers:{get:key=>{seen.push(key);return null;}},get body(){throw Error('BODY_READ');},get cookies(){throw Error('SESSION_READ');}},base,path);
 assert.deepEqual(result,{case:'ADMIN_PERSON_RSC_PREFETCH',status:200,redirect:'NONE',rscPresent:null,contentType:'ABSENT'});assert.deepEqual(seen,['location','content-type']);assert.equal(facts(response(null,900),base,path).status,null);
});

test('failure audit facts reveal only zero, one, other or read-error and reject lossy counts',()=>{
 assert.equal(delta('42','42'),'ZERO');assert.equal(delta('43','42'),'ONE');assert.equal(delta('44','42'),'OTHER');assert.equal(delta('41','42'),'OTHER');
 for(const raw of ['','NaN','42tail','9007199254740992',null])assert.equal(delta(raw,'42'),'READ_ERROR');
 assert.equal(delta('42',NaN),'READ_ERROR');assert.equal(delta('42',-1),'READ_ERROR');
});

test('content type is projected only to fixed media classes',()=>{for(const [raw,expected]of [['text/plain; charset=utf-8','TEXT_PLAIN'],['text/x-component','RSC'],['text/html; charset=utf-8','HTML'],['PRIVATE_VALUE','OTHER'],[null,'ABSENT']])assert.equal(facts(response(null,404,raw),base,path).contentType,expected);});
