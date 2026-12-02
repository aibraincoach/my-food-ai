import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {createTranslator} from 'next-intl';
import {resolveFoodMatchDetailed,matchFood} from '../src/lib/fdc/match.ts';import {estimateFood} from '../src/lib/fdc/estimate.ts';import {closestGenericFood} from '../src/lib/fdc/approximate.ts';import {drainOnce} from '../src/lib/worker/drain.ts';import {failureMessageKey} from '../src/lib/worker/failure-message.ts';
import {fixture} from './helpers/analysis-failure-fixture.mjs';
const aborted=()=>AbortSignal.abort(new DOMException('local deadline','TimeoutError'));
for(const [name,run] of [['resolution',db=>resolveFoodMatchDetailed(db,'rice','',aborted())],['match',()=>matchFood('rice','',{search:()=>{throw Error('No lookup')},choose:()=>{throw Error('No provider')}},aborted())],['estimate',()=>estimateFood('rice','',aborted())],['closest',db=>closestGenericFood(db,'rice','', 'rice',aborted())]])test(name+': actual exhausted budget stores local database reason, not model refusal',async()=>{
 const f=fixture(),original=fetch;globalThis.fetch=()=>{throw Error('No network allowed')};try{await drainOnce(f.db,{fixture:()=>run(f.db)})}finally{globalThis.fetch=original}
 assert.equal(f.reason,'fdc: Food resolution budget was exhausted.');assert.equal(f.calls.find(([n])=>n==='fail_job')[1].p_retriable,true);assert.equal(failureMessageKey(f.reason),'failureDatabaseBusy');
 for(const locale of ['en','ja']){const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url)));const t=createTranslator({locale,messages,namespace:'post'});assert.equal(t(failureMessageKey(f.reason)),messages.post.failureDatabaseBusy);assert.notEqual(t(failureMessageKey(f.reason)),messages.post.failureAnalysisRefused)}
});
