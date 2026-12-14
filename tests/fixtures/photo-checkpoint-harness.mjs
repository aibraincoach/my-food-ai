import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import {traceContext} from '../../src/lib/trace/context.ts';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../../src/lib/worker/removal-analysis-base.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
}).outputText;

const nutrition = {calories:1,protein_g:0,carbs_g:0,fat_g:0,fibre_g:null,
  sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:null};
export const foodForPhoto = id => ({
  name:id,portion_text:'1 g',portion_grams:1,box:null,mask_path:null,nutrition,
});

export function photoCheckpointHarness(photos,initial,{askAbout}={}) {
  const seen = new Set(initial.food_photo_ids);
  let now = 0;
  const deps = {
    '@/lib/trace/context': {traceContext},
    '@/lib/pipeline/photo-loader': {releaseLoadedPhotos: async () => {}},
    './jobs/correct': {
      replayCorrection: async (_db, _post, items, _pending, _history, _added, _rebuild, _single, batch) => {
        assert.ok(batch.length <= 8);
        now += 30_000;
        if (now >= traceContext.getStore().deadlineAt) throw new DOMException('Worker deadline', 'TimeoutError');
        if(askAbout&&batch.includes(askAbout)&&!_pending.length){
          return{result:{needs_input:{question:'What is in this batch?',short:'Clarify',options:[]}},rows:[]};
        }
        for (const photo of batch) {
          assert.ok(!seen.has(photo), photo + ' would be analyzed twice');
          seen.add(photo);
        }
        return {result:{needs_input:null}, rows:[
          ...items.map(item=>({...item,nutrition})),
          ...batch.map(foodForPhoto),
        ]};
      },
    },
  };
  const exports = {};
  vm.runInNewContext(code, {
    exports, require: name => deps[name] ?? require(name), Date:{now:()=>now}, crypto:globalThis.crypto,
  });
  return {
    seen,
    append(db,postId,job){
      return traceContext.run({postId,deadlineAt:now+270_000}, () =>
        exports.appendRemovalBasePhotos(db,postId,initial,photos,photos.slice(8),job));
    },
    answer(db,postId,job,question){
      return traceContext.run({postId,deadlineAt:now+270_000}, () =>
        exports.answerRemovalBaseQuestion(db,postId,job,question));
    },
    async run(db,postId,claim,requeue) {
      const elapsedByAttempt=[];
      let result;
      for(let attempt=0;attempt<4&&!result;attempt++){
        const job=await claim(attempt);
        const started=now;
        try{
          result=await traceContext.run({postId,deadlineAt:now+270_000}, () =>
            exports.appendRemovalBasePhotos(db,postId,initial,photos,photos.slice(8),job));
        }catch(error){
          assert.ok(error.status===503||error.name==='TimeoutError',String(error));
          await requeue(job,error);
        }
        elapsedByAttempt.push(now-started);
      }
      assert.ok(result?.base,'All batches should complete');
      assert.equal(seen.size,100);
      assert.deepEqual([...result.base.food_photo_ids],[...photos].sort());
      assert.equal(result.base.rows.length,100,'All photo nutrition is retained');
      assert.equal(result.base.rows.reduce((kcal,row)=>kcal+row.nutrition.calories,0),100);
      assert.ok(elapsedByAttempt.length>1);
      assert.ok(elapsedByAttempt.every(ms=>ms<270_000));
      return result.base;
    },
  };
}
