import test from 'node:test';
import assert from 'node:assert/strict';
process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:54321';
process.env.SUPABASE_SECRET_KEY ||= 'offline';
process.env.FDC_API_KEY ||= 'offline';
const {resolveProduct,USDA_WAIT_MS}=await import('../src/lib/fdc/barcode-resolver.ts');
const {chooseProduct,energyMisfit}=await import('../src/lib/fdc/barcode-choice.ts');
const {lookupOpenFoodFacts,OFF_READS_PER_MINUTE}=await import('../src/lib/fdc/open-food-facts.ts');
const GTIN='7622300761363',IDS={calories:1008,protein_g:1003,carbs_g:1005,fat_g:1004};
const usda=values=>Response.json({totalPages:1,foods:[{fdcId:7,description:'USDA biscuit',gtinUpc:GTIN,servingSizeUnit:'g',foodNutrients:Object.entries(values).map(([k,value])=>({nutrientId:IDS[k],value}))}]});
const off=v=>Response.json({status:1,product:{product_name:'OFF biscuit',quantity:'154 g',nutriments:{'energy-kcal_100g':v.calories,proteins_100g:v.protein_g,carbohydrates_100g:v.carbs_g,fat_100g:v.fat_g}}});
const none=Response.json.bind(null,{status:0}),empty=()=>Response.json({totalPages:1,foods:[]}),down=()=>new Response(null,{status:503});
const GOOD={calories:480,protein_g:5,carbs_g:70,fat_g:20};
let clock=Date.now();
async function scan(t,answers,options){
 // Each scan is in its own minute, so the read limit is only met in its own test.
 t.mock.timers.enable({apis:['Date'],now:clock+=120_000});
 const calls={usda:0,off:0};
 t.mock.method(globalThis,'fetch',async(input,init)=>{const url=new URL(input?.url??input);
  if(url.host==='api.nal.usda.gov'){calls.usda++;return answers.usda(init);}
  if(url.host==='world.openfoodfacts.org'){calls.off++;return answers.off();}
  if(url.pathname.endsWith('/barcode_corrections'))return Response.json(answers.own??null);
  return Response.json(null);});
 try{return {product:await resolveProduct(GTIN,'user-1',options),calls};}
 finally{t.mock.timers.reset();t.mock.restoreAll();}
}
test('USDA down: Open Food Facts answers the scan',async t=>{
 for(const usdaDown of [down,()=>new Response(null,{status:404}),()=>{throw new TypeError('fetch failed');}]){
  const {product}=await scan(t,{usda:usdaDown,off:()=>off(GOOD)});assert.equal(product.attribution,'off');assert.equal(product.per100g.calories,480);
 }
});
test('Open Food Facts down or refusing: USDA answers the scan',async t=>{
 for(const status of [500,429]){const {product}=await scan(t,{usda:()=>usda(GOOD),off:()=>new Response(null,{status})});assert.equal(product.fdcId,7);}
});
test('no product is an error while a service is down, and not found only when both answered',async t=>{
 await assert.rejects(scan(t,{usda:down,off:down}));
 await assert.rejects(scan(t,{usda:down,off:none}));
 await assert.rejects(scan(t,{usda:empty,off:down}),/open food facts/);
 assert.equal((await scan(t,{usda:empty,off:none})).product,null);
});
test('the record with all four numbers wins; when both agree, USDA',async t=>{
 const partial={calories:480,protein_g:5};
 assert.equal((await scan(t,{usda:()=>usda(partial),off:()=>off(GOOD)})).product.attribution,'off');
 assert.equal((await scan(t,{usda:()=>usda(GOOD),off:()=>off(partial)})).product.fdcId,7);
 assert.equal((await scan(t,{usda:()=>usda(GOOD),off:()=>off({...GOOD,calories:500})})).product.fdcId,7);
});
test('when both are complete and disagree, the one whose calories fit its own protein, carbs and fat wins',async t=>{
 const wrong={...GOOD,calories:2008}; // kilojoules typed as calories
 assert.equal((await scan(t,{usda:()=>usda(wrong),off:()=>off(GOOD)})).product.attribution,'off');
 assert.equal((await scan(t,{usda:()=>usda(GOOD),off:()=>off(wrong)})).product.fdcId,7);
 const record=per100g=>({per100g:{fibre_g:null,sugar_g:null,sodium_mg:null,...per100g}});
 const water=record({calories:0,protein_g:0,carbs_g:0,fat_g:0}),nearly=record({calories:2,protein_g:0,carbs_g:0,fat_g:0});
 assert.equal(chooseProduct(water,nearly),water);
 // The same high-fibre food, counted the American way (fibre in carbs) and the European way (not in carbs).
 for(const n of [{calories:327,protein_g:10,carbs_g:75,fat_g:3,fibre_g:20},{calories:327,protein_g:10,carbs_g:55,fat_g:3,fibre_g:20}])assert.equal(energyMisfit(n),0);
});
test('a complete label the person saved still wins, also with both services down',async t=>{
 const own={source:'label',name:'My label',serving_unit:'g',per_100:{...GOOD,calories:400,fibre_g:null,sugar_g:null,sodium_mg:null}};
 for(const answers of [{usda:()=>usda(GOOD),off:()=>off(GOOD)},{usda:down,off:down}]){const {product}=await scan(t,{...answers,own});assert.equal(product.per100g.calories,400);assert.equal(product.nutritionSource,'own');}
});
test('saving a scan asks only the service whose record was shown, and never swaps it for another while that one is down',async t=>{
 const both={usda:()=>usda(GOOD),off:()=>off({...GOOD,calories:500})};
 const saved=await scan(t,both,{source:'off'});assert.equal(saved.product.attribution,'off');assert.deepEqual(saved.calls,{usda:0,off:1});
 const other=await scan(t,both,{source:'usda'});assert.equal(other.product.fdcId,7);assert.equal(other.calls.off,0);
 await assert.rejects(scan(t,{...both,off:down},{source:'off'}),/503/);
 for(const [answers,source] of [[{...both,off:none},'off'],[{...both,usda:none},'usda']]){const gone=await scan(t,answers,{source});assert.equal(gone.product,null,'a record that is gone is not replaced by the other one');assert.equal(gone.calls[source==='off'?'usda':'off'],0);}
});
test('a slow USDA does not hold up a complete product',{timeout:USDA_WAIT_MS+6000},async t=>{
 const started=performance.now();let stopped=false;
 const slow=init=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>{stopped=true;reject(init.signal.reason);},{once:true}));
 const {product}=await scan(t,{usda:slow,off:()=>off(GOOD)});
 assert.equal(product.attribution,'off');assert.equal(stopped,true);assert.ok(performance.now()-started<USDA_WAIT_MS+2000);
});
test('no more than 15 reads a minute go to Open Food Facts; USDA still answers',async t=>{
 t.mock.timers.enable({apis:['Date'],now:clock+=120_000});let reads=0;
 t.mock.method(globalThis,'fetch',async input=>{const url=new URL(input?.url??input);if(url.host==='world.openfoodfacts.org'){reads++;return off(GOOD);}if(url.host==='api.nal.usda.gov')return usda(GOOD);return Response.json(null);});
 for(let i=0;i<OFF_READS_PER_MINUTE;i++)await lookupOpenFoodFacts(GTIN);
 await assert.rejects(lookupOpenFoodFacts(GTIN),/used up/);assert.equal(reads,OFF_READS_PER_MINUTE);
 assert.equal((await resolveProduct(GTIN,'user-1')).fdcId,7);assert.equal(reads,OFF_READS_PER_MINUTE);
 t.mock.timers.tick(60_000);assert.ok(await lookupOpenFoodFacts(GTIN));
});
