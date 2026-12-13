import test from 'node:test';
import assert from 'node:assert/strict';
process.env.FDC_API_KEY='scripted';process.env.MODEL_API_KEY='scripted';process.env.MODEL_API_BASE_URL='https://model.invalid/v1';process.env.NEXT_PUBLIC_SUPABASE_URL='https://trace.invalid';process.env.SUPABASE_SECRET_KEY='scripted';
const {readWineLabel,wineName,wineVolume,wineMetadata,WINE_STYLES}=await import('../src/lib/intake/wine-label.ts');
const {resolveWineNutrition,WINE_REFERENCES}=await import('../src/lib/pipeline/wine.ts');
const {readResolution,copiedResolution}=await import('../src/lib/nutrition/resolution.ts');
const {rescalePortionNutrition}=await import('../src/lib/nutrition/portion.ts');
const {persistAnalysis}=await import('../src/lib/pipeline/persist.ts');
const base={producer:'Example Estate',wine_name:'Reserve',vintage:'2021',grape_or_style:'Merlot',abv:13,printed_colour:null};
function database(caption=null){const saved=[],cache=new Map();return{saved,from(table){let key;const target={then(resolve){return Promise.resolve({data:[],error:null}).then(resolve)},async single(){return{data:{caption},error:null}},async maybeSingle(){return{data:table==='fdc_cache'&&cache.has(key)?{fetched_at:new Date().toISOString(),response:cache.get(key)}:null,error:null}}};let proxy;proxy=new Proxy(target,{get(o,k){if(k in o)return o[k];return(...args)=>{if(k==='eq'&&args[0]==='query')key=args[1];if(k==='upsert')cache.set(args[0].query,args[0].response);return proxy}}});return proxy},async rpc(name,args){if(name==='persist_analysis_with_facts')saved.push(args);return{data:false,error:null,status:200}}}}

test('label fields are nullable, short text and out-of-range ABV never become inferred values',()=>{
 assert.equal(readWineLabel(null),null);
 for(const abv of[0,4.9,25.1,Infinity,'12'])assert.equal(readWineLabel({...base,abv}).abv,null);
 assert.equal(readWineLabel({...base,producer:'A'}).producer,null);
 assert.equal(wineName(readWineLabel({...base,producer:null})),'Wine (label unreadable)');
 assert.equal(wineMetadata(readWineLabel({...base,abv:null})).abvSource,'unknown');
 assert.equal(wineMetadata(readWineLabel({...base,abv:null,grape_or_style:'Champagne'})).abvSource,'typical');
 assert.equal(WINE_STYLES.length,25);assert.equal(wineVolume('a glass of red from the bottle'),150);assert.equal(wineVolume('a bottle of wine'),750);
 assert.deepEqual(['glass','bottle','half bottle','ボトル','ハーフボトル'].map(wineVolume),[150,750,375,750,375]);
});
test('bottle amounts require the entire caption to be a short unambiguous amount phrase',()=>{
 for(const caption of ['a bottle of wine','one bottle','whole bottle of red wine','ボトル1本','ワインボトル一本','bottle of Château Margaux.'])assert.equal(wineVolume(caption),750,caption);
 for(const caption of ['half bottle','half a bottle of wine','half-bottle','ハーフボトル'])assert.equal(wineVolume(caption),375,caption);
 for(const caption of ['a bottle of wine split among friends','half bottle of wine split among friends','a bottle of wine shared between friends','a bottle of wine for dinner','a bottle of wine, I had two glasses','shared a bottle with 4 friends','bottle of red and 2 glasses of white','we opened a bottle. I had a glass','half a glass, not a half bottle','half bottle with dinner','a bottle of two glasses','bottle of wine and beer','bottle of red; I drank it','bottle of wine 2021','bottle of wine\nI had some',null])assert.equal(wineVolume(caption),150,String(caption));
});
test('actual persist uses only reviewed colour detail, retains per-item wine, strict ABV and declared weights through volume edits',async()=>{
 const original=fetch;let calls=[],mode='normal';
 globalThis.fetch=async input=>{
  const u=new URL(input);if(u.hostname==='trace.invalid')return new Response(null,{status:201});
  assert.equal(u.hostname,'api.nal.usda.gov');assert.match(u.pathname,/\/food\/\d+$/,'no search or second model call');
  const id=Number(u.pathname.split('/').at(-1));calls.push(id);const pin=Object.values(WINE_REFERENCES).find(p=>p.id===id);assert.ok(pin);
  return Response.json({fdcId:id,description:mode==='identity'?'Wrong reference':pin.name,dataType:id===2710687?'Survey (FNDDS)':'SR Legacy',foodPortions:mode==='portion'?[]:id===2710687?[{portionDescription:'1 fl oz',gramWeight:30}]:[{amount:1,gramWeight:pin.grams,measureUnit:{name:'undetermined'},modifier:'fl oz'}],foodNutrients:[{nutrient:{id:1008,name:'Energy',unitName:'KCAL'},amount:85},{nutrient:{id:1003,name:'Protein',unitName:'G'},amount:1},{nutrient:{id:1004,name:'Fat',unitName:'G'},amount:1},{nutrient:{id:1005,name:'Carbohydrate',unitName:'G'},amount:2},{nutrient:{id:1018,name:'Alcohol',unitName:'G'},amount:99}]});
 };
 try{
  for(const [label,caption,colour,abv]of[[base,null,'red',13],[{...base,grape_or_style:'Champagne',abv:null},'bottle','sparkling',12],[{...base,abv:null},null,'red',null],[{...base,producer:null},null,'red',13],[{...base,grape_or_style:'Mystery',printed_colour:'rose'},'half bottle','rose',13],[{...base,grape_or_style:'Koshu'},null,'white',13]]){
   calls=[];const db=database(caption),wine=readWineLabel(label);
   await persistAnalysis(db,{postId:'p',userId:'u',regions:[],captionOnly:[{regionIndex:null,name:wineName(wine),portionGrams:null,portionText:null,confidence:1,wine}],summary:'',needsInput:null},undefined,'job');
   const row=db.saved[0].p_items[0],n=row.nutrition,ml=wineVolume(caption);assert.deepEqual(calls,[WINE_REFERENCES[colour].id]);
   assert.equal(row.name,wineName(wine));assert.equal(row.portion_text,`${ml} ml`);assert.ok(Math.abs(row.portion_grams-ml/29.5735295625*WINE_REFERENCES[colour].grams)<1e-8);
   assert.ok(n.calories>0);const alcohol=n.micronutrients.find(n=>n.nutrientId===1018);if(abv===null)assert.equal(alcohol,undefined);else assert.ok(Math.abs(alcohol.value-ml*abv/100*.789)<1e-8);
   assert.deepEqual(readResolution(n.resolution).displayName,wine.producer&&wine.wine_name?undefined:{key:"wineLabelUnreadable"});const metadata=readResolution(n.resolution).wine;assert.ok(metadata);assert.deepEqual(copiedResolution(n.resolution).wine,metadata);assert.ok(Buffer.byteLength(JSON.stringify(n.resolution))<2048);
   const rescaled=rescalePortionNutrition({...n,post_item_id:'x'},row.portion_grams,123,`${ml} ml`,`${ml*2} ml`);assert.equal(rescaled.calories,n.calories*2);assert.deepEqual(rescaled.resolution.wine,metadata);
   if(alcohol)assert.equal(rescaled.micronutrients.find(n=>n.nutrientId===1018).value,alcohol.value*2);
  }
  for(const labels of [[base,base],[{...base,grape_or_style:'Chardonnay'},base]]){
   const db=database('a bottle of wine');await persistAnalysis(db,{postId:'p',userId:'u',regions:[],captionOnly:labels.map(label=>{const wine=readWineLabel(label);return{regionIndex:null,name:wineName(wine),portionGrams:null,portionText:null,confidence:1,wine};}),summary:'',needsInput:null},undefined,'job');
   assert.equal(db.saved[0].p_items.length,2);for(const row of db.saved[0].p_items){assert.equal(row.portion_text,'150 ml');assert.ok(row.nutrition.calories>0);assert.ok(Math.abs(row.nutrition.micronutrients.find(n=>n.nutrientId===1018).value-150*13/100*.789)<1e-8);}
  }
  calls=[];const unknown=await resolveWineNutrition(database(),readWineLabel({...base,grape_or_style:'Mystery'}),null,new AbortController().signal);assert.equal(unknown.scaled.calories,null);assert.deepEqual(calls,[]);
  for(mode of['identity','portion']){const r=await resolveWineNutrition(database(),readWineLabel(base),null,new AbortController().signal);assert.equal(r.scaled.calories,null);assert.equal(r.grams,null);}
 }finally{globalThis.fetch=original;}
});
test('existing identify request transcribes wine beside ordinary meal items, with one request and nullable schema',async()=>{
 const {identifyItems}=await import('../src/lib/meta/spark.ts');const original=fetch;let calls=0;
 globalThis.fetch=async(input,init)=>{
  const url=new URL(input);if(url.hostname==='trace.invalid')return new Response(null,{status:201});
  assert.equal(url.hostname,'model.invalid');calls++;const body=JSON.parse(init.body);
  assert.ok(body.text.format.schema.properties.items.items.required.includes('wine'));
  assert.match(body.instructions,/never infer|Never infer/);
  return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify({items:[{region_index:null,name:'guessed brand',portion_text:null,portion_grams:null,confidence:1,wine:base},{region_index:null,name:'Bread',portion_text:'slice',portion_grams:30,confidence:1,wine:null}],summary:'Wine and bread',needs_input:null,nutrition_label:false})}]}],usage:{input_tokens:10,output_tokens:20}});
 };
 try{const meal=await identifyItems(new Uint8Array([1]),'image/jpeg',null,[]);assert.equal(calls,1);assert.equal(meal.items.length,2);assert.equal(meal.items[0].name,'Example Estate Reserve 2021');assert.deepEqual(meal.items[0].wine,base);assert.equal(meal.items[1].name,'Bread');assert.equal(meal.items[1].wine,null);}finally{globalThis.fetch=original;}
});
