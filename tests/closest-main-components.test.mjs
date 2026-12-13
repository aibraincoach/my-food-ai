import test from 'node:test';import assert from 'node:assert/strict';
process.env.MODEL_API_BASE_URL='http://127.0.0.1:1/v1';process.env.MODEL_API_KEY='offline';
process.env.NEXT_PUBLIC_SUPABASE_URL='https://components-trace.invalid';process.env.SUPABASE_SECRET_KEY='offline';
const {hasMainComponents,validMainComponents}=await import('../src/lib/fdc/main-components.ts');
const {resolveFoodMatchDetailed}=await import('../src/lib/fdc/match.ts');
const {FDC_SEARCH_CACHE_KIND}=await import('../src/lib/fdc/client.ts');
const {encodeCacheFood}=await import('../src/lib/fdc/cache.ts');
const {traceContext}=await import('../src/lib/trace/context.ts');
const food=(description,additionalDescriptions)=>({fdcId:2709146,description,additionalDescriptions,dataType:'Survey (FNDDS)',foodCategory:'Soups, sauces, and gravies',foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:51}]});
test('candidate text must contain every target component, with whole phrase and plural tolerance',()=>{
 assert.equal(hasMainComponents(food('Soup, rice'),['noodles','coconut milk']),false);
 assert.equal(hasMainComponents(food('Soup, chicken noodle'),['chicken','noodles']),true);
 assert.equal(hasMainComponents(food('Soup, chicken'),['chicken','noodles']),false);
 assert.equal(hasMainComponents(food('Soup, noodle','with coconut milk'),['noodles','coconut milk']),true);
 assert.equal(hasMainComponents(food('Soup, coconut','milk'),['coconut milk']),false);
 assert.equal(hasMainComponents(food('Banana, raw'),['banana']),true);
 assert.equal(hasMainComponents(food('Soup, noodles'),[]),false);
 assert.equal(validMainComponents(['a','b','c','d']),false);
 for(const [record,component]of[['bus','bu'],['glass','glas'],['hummus','hummu'],['coconut milk','nut']])assert.equal(hasMainComponents(food(record),[component]),false);
 for(const [record,component]of[['cookies','cookie'],['peaches','peach'],['berries','berry'],['tomatoes','tomato']])assert.equal(hasMainComponents(food(record),[component]),true);
});
async function run(components,description='Soup, rice',decisionId=2709146){
 const old=globalThis.fetch,schemas=[],rows=[];let closest=0;
 const db={from(table){assert.equal(table,'fdc_cache');let key;const q={select(){return q},eq(_,v){key=v;return q},abortSignal(){return q},async maybeSingle(){return{data:{fetched_at:new Date().toISOString(),response:{kind:FDC_SEARCH_CACHE_KIND,query:key.slice(FDC_SEARCH_CACHE_KIND.length+1),payload:{foods:[encodeCacheFood(food(description))]}}},error:null}}};return q;}};
 globalThis.fetch=async(input,init)=>{assert.equal(new URL(input).origin,'http://127.0.0.1:1');const request=JSON.parse(init.body),schema=request.text.format.name,body=JSON.parse(request.input[0].content[0].text);schemas.push(schema);let value;
 if(schema==='closest_food'){closest++;value={id:decisionId,reason:'Scripted choice',main_components:components};}
 else if(schema==='search_query')value={id:null,query:body.searches_remaining===1?'soup with noodles':null,query_food:body.searches_remaining===1?'soup':null,reason:'No exact reference'};
 else{assert.equal(schema,'nutrition_estimate');assert.equal('maximum_kcal_per_100g'in body,false);value={food:true,basis:'coconut noodle soup',drink:'not a drink',calories:90,protein_g:4,carbs_g:8,fat_g:5,fibre_g:1,sugar_g:1,sodium_mg:100,caffeine_mg:0};}
 return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});};
 try{return {result:await traceContext.run({postId:null,traceRows:rows},()=>resolveFoodMatchDetailed(db,'curry laksa','',undefined,{approximate:true,portionText:'1 bowl'})),schemas,closest,rows};}finally{globalThis.fetch=old;}
}
for(const components of [['noodles','coconut milk'],[],['a','b','c','d']])test('components refusal on both searches reaches labelled estimate: '+JSON.stringify(components),async()=>{
 const {result,schemas,closest,rows}=await run(components);assert.equal(result.food.approximation.kind,'estimate');assert.equal(result.food.foodNutrients[0].value,90);assert.equal(result.unavailable,null);assert.equal(closest,2);assert.deepEqual(schemas,['search_query','closest_food','search_query','closest_food','nutrition_estimate']);assert.ok(rows.some(row=>row.response_text?.includes('components:')));
});
test('a matching chicken noodle record remains a closest result',async()=>{const {result,schemas}=await run(['chicken','noodles'],'Soup, chicken noodle');assert.equal(result.food.approximation.kind,'closest');assert.deepEqual(schemas,['search_query','closest_food']);});
test('stored source-reference context with known nutrition does not render an unavailable food',async()=>{
 const {mealSummaryMessage,formatCommentMessage}=await import('../src/lib/posts/comment-message.ts');const {nutritionTranslator}=await import('../src/i18n/nutrition.ts');
 const message=mealSummaryMessage({calories:331.5,protein_g:23.01,carbs_g:44.07,fat_g:7.475},[{name:'Laksa',kind:'closest',basis:'Soup, rice'}],[{name:'Laksa',sourceRef:'2709146'}]);
 for(const locale of ['en','ja']){const text=formatCommentMessage(message,nutritionTranslator(locale),locale);assert.ok(text.includes('Soup, rice'));assert.doesNotMatch(text,/unavailable|not available|不明|利用でき/u);}
});

test('empty components retain the model refusal in traces while preserving the estimate fallback', async()=>{
 const {result,schemas,rows}=await run([],'Soup, rice',null);
 assert.equal(result.food.approximation.kind,'estimate');
 assert.deepEqual(schemas,['search_query','closest_food','search_query','closest_food','nutrition_estimate']);
 const refusals=rows.filter(row=>row.response_text?.includes('components:')).map(row=>JSON.parse(row.response_text));
 assert.equal(refusals.length,2);
 for(const refusal of refusals){
  assert.equal(refusal.reason,'components: target components missing or invalid.');
  assert.equal(refusal.model_refusal_reason,'Scripted choice');
 }
});
