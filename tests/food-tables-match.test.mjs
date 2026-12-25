// #1960, #1985: every published table goes through one matcher, one set of checks and one scaler.
import test from 'node:test';import assert from 'node:assert/strict';
import {japanFood,japanRows,offered,tableRow} from './fixtures/japan-food.mjs';
import {parseReferenceFood} from '../src/lib/foods/reference.ts';
import {matchFood} from '../src/lib/fdc/match.ts';
import {farFromTypical,foodRef,scaleNutrition} from '../src/lib/fdc/nutrients.ts';
import {isFoodRef,isTableRef,tableCredits,tableSource} from '../src/lib/foods/refs.ts';

test('a stored reference names its table, and nothing else passes for one',()=>{
 assert.deepEqual(['mext:01088','uk:16-361','canada:4567'].map(tableSource),['mext','uk','canada']);
 for(const bad of ['01088','mext:1088','mext:01088junk','fdc:01088','off:01088','uk:','uk:a b','canada:12a',1088,null])assert.equal(isTableRef(bad),false,String(bad));
 for(const good of ['2708403','uk:16-361'])assert.equal(isFoodRef(good),true);for(const bad of ['0','estimate:rice','label',null])assert.equal(isFoodRef(bad),false,String(bad));
 assert.deepEqual(tableCredits([{source_ref:'canada:1'},{source_ref:'uk:1'},{source_ref:'uk:2'},{source_ref:'123'},{source_ref:null}]),['uk','canada']);
});
test('every real Japanese row is readable; a damaged row fails visibly',()=>{
 for(const row of japanRows.filter(row=>row.name_en))assert.equal(parseReferenceFood(tableRow(row)).record,row.food_number);
 const row=tableRow(japanRows[0]);
 for(const change of [{record:1088},{name:' '},{nutrients:{1008:'343'}},{nutrients:{1008:Infinity}},{marks:{1008:'unknown'}},{food_table:'other'},{portions:null}])assert.throws(()=>parseReferenceFood({...row,...change}),/invalid/);
});
test('raw, wrong kind of food, wrong species and one part of a dish are never offered',async()=>{
 assert.equal(await offered('cooked rice',japanFood('01088')),true);
 assert.equal(await offered('baked squid',japanFood('10345')),false);
 assert.equal(await offered('pork belly',japanFood('01088',{food_group:'07'})),false);
 assert.equal(await offered('cooked salmon',japanFood('11129',{name:'Pork, belly, cooked'})),false);
 assert.equal(await offered('pork belly and rice',japanFood('11129',{name:'Pork, belly, cooked'})),false);
 assert.equal(await offered('cooked rice',japanFood('01088',{nutrients:{1008:350,1003:2.5}})),false,'too dense for cooked rice');
 for(const kcal of [902,910,911])assert.equal(await offered('olive oil',japanFood('01088',{name:'Oil, olive',food_group:'14',nutrients:{1008:kcal,1004:100}})),kcal<=910);
});
test('miso powder and paste never stand in for a bowl of miso soup',async()=>{
 for(const id of ['17049','17050'])assert.equal(await offered('miso soup',japanFood(id),'a prepared bowl'),false,id);
});
test('a raw or dry food takes only a record of the same state',async()=>{
 for(const name of ['Raw rice','Uncooked rice','Dry rice'])assert.equal(await offered(name,japanFood('01088')),false,name);
 for(const [name,record] of [['Raw rice','Rice, raw'],['Dry rice','Rice, dry']])assert.equal(await offered(name,japanFood('01088',{name:record})),true,name);
});
test('a drink given by volume takes only a record that says what a volume weighs',async()=>{
 const tea=japanFood('01088',{name:'Tea, green, brewed',food_group:'16',nutrients:{1008:2,1003:0.2}});
 assert.equal(await offered('green tea',tea,'','200 g'),true);assert.equal(await offered('green tea',tea,'','200 ml'),false);
 assert.equal(await offered('cooked rice',japanFood('01088'),'','1 bowl (200 ml)'),true,'a food in a measured bowl is still a food');
});
test('the chosen record keeps its own identity, and trace or unmeasured nutrients keep their words',async()=>{
 const rice=japanFood('01088'),result=await matchFood('cooked rice','',{search:async()=>[rice],choose:async(_n,_c,[food])=>({id:food.sourceRef,query:null,reason:'same food'})});
 const n=scaleNutrition(result.food,150);
 assert.equal(n.sourceRef,'mext:01088');assert.equal(n.calories,234);assert.equal(n.proteinG,3.75);assert.equal(n.recordDescription,rice.description);
 assert.deepEqual([1109,2000].map(id=>{const m=n.micronutrients.find(row=>row.nutrientId===id);return[m.value,m.marker];}),[[null,'trace'],[null,'not_measured']]);
 assert.equal(scaleNutrition(result.food,null).calories,null);
});
test('two records with the same number in different tables stay two candidates',async()=>{
 const uk={...japanFood('01088'),sourceRef:'uk:01088',dataType:'UK CoFID',description:'Rice, white, boiled'},jp=japanFood('01088');let ids;
 await matchFood('cooked rice','',{search:async()=>[uk,jp],choose:async(_n,_c,foods)=>{ids=foods.map(f=>f.sourceRef);return{id:null,query:null,reason:''};}},undefined,undefined,{maxSearches:1});
 assert.deepEqual(ids,['uk:01088','mext:01088']);
});
test('a drink given in ml is never matched, not even as the closest record, to a table that states no volume',async()=>{
 const {closestReferenceRefusal}=await import('../src/lib/fdc/approximate.ts');const tea=japanFood('01088',{name:'Tea, black, infusion',food_group:'16',nutrients:{1008:1}});
 assert.equal(closestReferenceRefusal('black tea',tea,{caption:'',names:['black tea'],portionText:'240 ml'}),'volume');
 assert.notEqual(closestReferenceRefusal('black tea',tea,{caption:'',names:['black tea'],portionText:'one cup'}),'volume');
 assert.equal(await offered('black tea',tea,'','240 ml'),false);assert.equal(await offered('black tea',tea,'','one cup'),true);
});
test('a record far from what the food usually has is refused, unless it names the food',()=>{
 const record=(name,kcal)=>japanFood('01088',{name,nutrients:{1008:kcal,1003:1,1004:1,1005:1}});
 for(const [name,kcal,typical,refused] of [
  ['sambal',21,150,true],['sambal',887,150,true],['sambal',93,150,false],            // thin sauce, pure oil, chilli paste
  ['beef rendang',113,190,true],['beef rendang',209,190,false],
  ['clear broth',5,30,false],                                                          // small foods may differ by a lot in proportion
  ['sambal',21,null,false],['sambal',21,0,false],                                      // no figure, no opinion
 ])assert.equal(farFromTypical(name,record('Chile, canned',kcal),typical),refused,`${name} ${kcal} ${typical}`);
 assert.equal(farFromTypical('potatoes',record('Potatoes, baked, NFS',93),300),false,'the record names the food');
});
test('the matcher drops such a pick, searches on and never offers it again',async()=>{
 const thin=japanFood('01088',{record:'90001',name:'Chile, red, canned',nutrients:{1008:21,1003:1,1004:1,1005:4}}),paste=japanFood('01088',{record:'90002',name:'Chile paste, fried',nutrients:{1008:140,1003:2,1004:11,1005:8}});
 const offeredIds=[];
 const result=await matchFood('sambal','',{search:async query=>query==='sambal'?[thin]:[thin,paste],choose:async(_n,_c,foods)=>{offeredIds.push(foods.map(foodRef));return offeredIds.length===1?{id:foodRef(thin),query:'chile paste',reason:'chilli sauce',typical_kcal:150}:{id:foodRef(paste),query:null,reason:'fried paste',typical_kcal:150};}});
 assert.equal(result.food.description,'Chile paste, fried');assert.deepEqual(offeredIds,[['mext:90001'],['mext:90002']]);
});
test('after a refused pick without a new search, the model is asked once more about the records that are left',async()=>{
 const thin=japanFood('01088',{record:'90001',name:'Chile, red, canned',nutrients:{1008:21,1003:1,1004:1,1005:4}}),green=japanFood('01088',{record:'90003',name:'Chile, green, canned',nutrients:{1008:21,1003:1,1004:1,1005:4}}),paste=japanFood('01088',{record:'90002',name:'Chile paste, fried',nutrients:{1008:140,1003:2,1004:11,1005:8}});
 const run=async(records,picks,control)=>{const asked=[],searches=[];const result=await matchFood('sambal','',{search:async query=>{searches.push(query);return records;},choose:async(_n,_c,foods,retry)=>{asked.push([foods.map(foodRef),retry]);return{query:null,reason:'chilli',typical_kcal:150,...picks[asked.length-1]};}},undefined,undefined,control);return{result,asked,searches};};
 const second=await run([thin,paste],[{id:'mext:90001'},{id:'mext:90002'}]);
 assert.equal(second.result.food.description,'Chile paste, fried');assert.deepEqual(second.asked,[[['mext:90001','mext:90002'],false],[['mext:90002'],true]]);assert.equal(second.searches.length,1,'no second search');
 // Also with one search, as for packaged products.
 assert.equal((await run([thin,paste],[{id:'mext:90001'},{id:'mext:90002'}],{maxSearches:1})).result.food.description,'Chile paste, fried');
 // Nothing is left: the model may still name a better search, and does.
 const search=await run([thin],[{id:'mext:90001'},{id:null,query:'chile paste',query_food:'chile'},{id:null}]);
 assert.deepEqual(search.asked[1],[[],true]);assert.match(search.searches[1],/chile paste/);
 // Two refused picks in one search end it.
 const both=await run([thin,green,paste],[{id:'mext:90001'},{id:'mext:90003'}]);
 assert.equal(both.result.food,null);assert.equal(both.asked.length,2);assert.match(both.result.reason,/composition/);
});
test('every nutrient the food tables hold has a name in the table a person reads, in both languages',async()=>{
 const {readFileSync}=await import('node:fs');const {referenceFood}=await import('../src/lib/foods/reference.ts');
 const {nutritionTableRows}=await import('../src/lib/nutrition/table.ts');const {createTranslator}=await import('next-intl');
 const keep=readFileSync(new URL('../scripts/food-tables/build.py',import.meta.url),'utf8').match(/^KEEP = \{([^}]+)\}/m)[1].match(/\d+/g);assert.ok(keep.includes('1018'));
 const food=referenceFood({...parseReferenceFood(tableRow(japanRows.find(row=>row.food_number==='01088'))),nutrients:Object.fromEntries(keep.map(id=>[id,1]))}),n=scaleNutrition(food,100);
 for(const locale of ['en','ja']){
  const messages=JSON.parse(readFileSync(new URL(`../messages/${locale}.json`,import.meta.url),'utf8')),t=namespace=>createTranslator({locale,messages,namespace});
  const rows=nutritionTableRows([{name:'wine',...n}],t('nutrition'),t('nutrients'),locale);
  assert.deepEqual(rows.filter(row=>/^\d+$/.test(row.name)).map(row=>row.name),[],locale);
  assert.ok(rows.some(row=>row.name===(locale==='en'?'Alcohol':'アルコール')),locale);
 }
});

