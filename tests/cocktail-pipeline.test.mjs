import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
process.env.MODEL_API_BASE_URL='https://model.invalid/v1';process.env.MODEL_API_KEY='scripted';process.env.FDC_API_KEY='scripted';process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.invalid';process.env.SUPABASE_SECRET_KEY='scripted';
const {default:analyze}=await import('../src/lib/worker/jobs/analyze.ts');
const {COCKTAIL_RECIPES,COCKTAIL_REFERENCES}=await import('../src/lib/intake/cocktail-recipes.ts');
const {gramsFromDeclaredPortion}=await import('../src/lib/nutrition/units.ts');
const raw=JSON.parse(readFileSync(new URL('./fixtures/cocktail-usda-portions.json',import.meta.url),'utf8'));
// Captured public identity/portion shapes, with clearly scripted nutrient numbers.
const foods=raw.map(f=>({...f,foodCategory:'beverages',foodNutrients:[{nutrient:{id:1008,name:'Energy',unitName:'KCAL'},amount:100},{nutrient:{id:1003,name:'Protein',unitName:'G'},amount:1},{nutrient:{id:1004,name:'Total lipid (fat)',unitName:'G'},amount:1},{nutrient:{id:1005,name:'Carbohydrate, by difference',unitName:'G'},amount:1},{nutrient:{id:1018,name:'Alcohol',unitName:'G'},amount:10},{nutrient:{id:1057,name:'Caffeine',unitName:'MG'},amount:0}]}));
function database(caption){const saved=[],cache=new Map();return{saved,from(table){let key;const target={then(resolve){return Promise.resolve({data:[],error:null}).then(resolve)},async single(){return{data:table==='posts'?{caption}:null,error:null}},async maybeSingle(){return{data:table==='fdc_cache'?(cache.has(key)?{fetched_at:new Date().toISOString(),response:cache.get(key)}:null):table==='posts'?{id:'post',user_id:'owner',analysis_initialized_at:null,question:null,caption}:null,error:null}}};let proxy;proxy=new Proxy(target,{get(o,k){if(k in o)return o[k];return(...args)=>{if(k==='eq'&&args[0]==='query')key=args[1];if(k==='upsert')cache.set(args[0].query,args[0].response);return proxy}}});return proxy},async rpc(name,args){assert.notEqual(name,'meal_prior_candidates','recipe dispatch precedes prior model work');if(name==='persist_analysis_with_facts')saved.push(args);return{data:false,error:null,status:200}}}}

test('32 EN/JA actual analyze/persist cases use reviewed ids verbatim, exact declared weights and no search/model requests',async()=>{
 const original=fetch,log=console.error,info=console.info;console.error=()=>{};console.info=()=>{};
 let calls=[],mode='normal';const cases=[];
 globalThis.fetch=async(input)=>{
  const u=new URL(input);if(u.hostname==='trace.invalid')return new Response(null,{status:201});
  assert.equal(u.hostname,'api.nal.usda.gov','recipes make zero model calls');
  assert.match(u.pathname,/^\/fdc\/v1\/food\/\d+$/,'recipes make zero search requests');
  const id=Number(u.pathname.split('/').at(-1));calls.push(id);const f=foods.find(f=>f.fdcId===id);assert.ok(f,'fixture for reviewed id '+id);
  return Response.json({...f,...(mode==='missing'?{foodPortions:[]}:mode==='identity'?{description:'Different food'}:mode==='weight'?{foodPortions:f.foodPortions.map(p=>({...p,gramWeight:p.gramWeight+1}))}:{})});
 };
 try{
  for(const recipe of COCKTAIL_RECIPES)for(const caption of[recipe.name,recipe.ja]){
   calls=[];const db=database(caption);await analyze(db,{id:'job',post_id:'post',payload:{}});assert.equal(db.saved.length,1);
   const rows=db.saved[0].p_items;assert.deepEqual(rows.map(r=>r.name),recipe.ingredients.map(i=>i.name));
   for(const row of rows){
    const record=foods.find(food=>String(food.fdcId)===row.nutrition.source_ref);
    assert.deepEqual({description:row.nutrition.record_description,dataType:row.nutrition.record_data_type},
     record?{description:record.description,dataType:record.dataType}:{description:null,dataType:null},
     caption+'/'+row.name+' keeps the actual pinned record pair, or explicit nulls for non-FDC sources');
   }
   const expectedIds=[...new Set(recipe.ingredients.filter(i=>!i.zeroKcal&&COCKTAIL_REFERENCES[i.name]&&'fdcId'in COCKTAIL_REFERENCES[i.name]).map(i=>COCKTAIL_REFERENCES[i.name].fdcId))];
   assert.deepEqual([...calls].sort((a,b)=>a-b),expectedIds.sort((a,b)=>a-b));
   for(const[row,i]of rows.map((row,n)=>[row,recipe.ingredients[n]])){
    const pin=COCKTAIL_REFERENCES[i.name];
    if(i.zeroKcal){assert.equal(row.nutrition.calories,0);continue;}
    if(!pin||'unavailable'in pin){assert.equal(row.nutrition.calories,null);assert.equal(row.portion_grams,null);continue;}
    const grams=gramsFromDeclaredPortion(i.amount,i.unit,[pin.portion]).grams;
    assert.ok(Math.abs(row.portion_grams-grams)<1e-9,caption+'/'+i.name);
    assert.ok(Math.abs(row.nutrition.calories-grams)<1e-9,'scripted100kcal/100g scaled by the declared pair');
    assert.equal(row.nutrition.source_ref,String(pin.fdcId));
    assert.equal(row.nutrition.resolution.source,'selected');assert.equal(row.nutrition.resolution.reference,String(pin.fdcId));assert.equal(row.nutrition.resolution.name,i.name);
    if(i.unit==='ml')assert.equal(row.portion_text,`${i.amount} ml`);
    if(pin.approximation){const approx=row.nutrition.micronutrients.find(n=>n.approximation)?.approximation;assert.equal(approx?.kind,'closest');assert.equal(approx.basis,pin.approximation);assert.equal(row.nutrition.record_description,pin.recordName,'approximations retain the actual pinned record, including ginger ale for ginger beer');}
   }
   assert.equal(db.saved[0].p_identify_model,null);cases.push({caption,ids:calls,unknown:rows.filter(r=>r.nutrition.calories===null).map(r=>r.name),searchRequests:0,modelRequests:0});
  }
  for(const caption of['zombie cocktail','謎のカクテル','nebula cocktail']){
   calls=[];const db=database(caption);await analyze(db,{id:'job',post_id:'post',payload:{}});const rows=db.saved[0].p_items;assert.equal(rows.length,1);assert.match(rows[0].name,/unknown cocktail/);assert.equal(rows[0].nutrition.calories,null);assert.equal(rows[0].nutrition.record_description,null);assert.equal(rows[0].nutrition.record_data_type,null);assert.equal(calls.length,0);assert.equal(rows[0].nutrition.source_ref,'unavailable:unknown_cocktail:'+caption);assert.equal(rows[0].nutrition.resolution,null);
  }
  for(mode of['missing','identity','weight']){
   const db=database('Margarita');await analyze(db,{id:'job',post_id:'post',payload:{}});
   assert.ok(db.saved[0].p_items.every(r=>r.nutrition.calories===null),'missing/drifted pins fail visibly: '+mode);
   assert.ok(db.saved[0].p_items.every(r=>r.portion_grams===null));
   assert.ok(db.saved[0].p_items.every(r=>r.nutrition.record_description===null&&r.nutrition.record_data_type===null));
  }
  if(process.env.MFA_COCKTAIL_RECEIPT)writeFileSync(process.env.MFA_COCKTAIL_RECEIPT,JSON.stringify({kind:'Actual handler/persist arguments; scripted nutrition, captured USDA portion shapes; no live requests',cases},null,2));
 }finally{globalThis.fetch=original;console.error=log;console.info=info;}
});
