import test from 'node:test';import assert from 'node:assert/strict';
const {default:analyze}=await import('../src/lib/worker/jobs/analyze.ts');
test('all three unknown names with a photo enter the ordinary analysis boundary, never recipe persistence',async()=>{
 for(const caption of ['zombie cocktail','謎のカクテル','nebula cocktail']){
  let ordinary=0,persist=0;const db={from(table){let selection;const q={select(value){selection=value;return q},eq(){return q},order(){return q},limit(){return q},async maybeSingle(){if(table==='posts'&&selection==='user_id,caption,eaten_at,author_locale'){ordinary++;throw Error('ordinary-analysis-boundary')}return{data:{user_id:'owner',caption,analysis_initialized_at:null},error:null}},then(resolve){return Promise.resolve({data:table==='post_media'?[{id:'photo',not_eaten:false}]:[],error:null}).then(resolve)}};return q},async rpc(){persist++;throw Error('unexpected recipe persistence')}};
  await assert.rejects(()=>analyze(db,{id:'job',post_id:'post',payload:{operator:true}}),/ordinary-analysis-boundary/);assert.equal(ordinary,1);assert.equal(persist,0);
 }
});
