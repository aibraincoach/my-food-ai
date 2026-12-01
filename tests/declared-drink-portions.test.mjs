import test from'node:test';import assert from'node:assert/strict';import{declaredPortionsFromDetail,gramsFromDeclaredPortion}from'../src/lib/nutrition/units.ts';import{encodeCacheFood,decodeCacheFood}from'../src/lib/fdc/cache.ts';
test('only explicitly declared matching ml/fl oz/tsp/count portions provide a weight',()=>{
 const portions=declaredPortionsFromDetail({foodPortions:[{amount:1,gramWeight:27.8,measureUnit:{name:'undetermined'},modifier:'fl oz'},{amount:1,gramWeight:4,measureUnit:{name:'tsp'}},{amount:1,gramWeight:1.5,measureUnit:{name:'sprig'}},{amount:1,gramWeight:10,measureUnit:{name:'wedge'}},{amount:1,gramWeight:200,measureUnit:{name:'cup'}},{amount:-1,gramWeight:1,measureUnit:{name:'ml'}}]});
 assert.equal(portions.length,5);assert.equal(gramsFromDeclaredPortion(29.5735295625,'ml',portions).grams,27.8);assert.equal(gramsFromDeclaredPortion(2,'tsp',portions).grams,8);assert.equal(gramsFromDeclaredPortion(6,'sprig',portions).grams,9);assert.equal(gramsFromDeclaredPortion(1,'wedge',portions).grams,10);assert.equal(gramsFromDeclaredPortion(150,'ml',[]),null);assert.ok(gramsFromDeclaredPortion(150,'ml',[{unit:'tsp',amount:1,gramWeight:4,description:'tsp'}]).grams>0);
});
test('declared portions survive the existing compact cache; malformed cached weights are rejected',()=>{
 const f={fdcId:1,description:'Wine',dataType:'SR Legacy',foodNutrients:[],declaredPortions:[{unit:'ml',amount:150,gramWeight:148,description:'ml'}]};assert.deepEqual(decodeCacheFood(encodeCacheFood(f)).declaredPortions,f.declaredPortions);assert.throws(()=>decodeCacheFood({...encodeCacheFood(f),declaredPortions:[{unit:'ml',amount:150,gramWeight:-2,description:'ml'}]}),/Invalid declared/);
});

const raw=JSON.parse(await(await import('node:fs/promises')).readFile(new URL('./fixtures/cocktail-usda-portions.json',import.meta.url),'utf8'));
test('saved USDA FNDDS descriptions expose no-ice quantities; SR Legacy and Foundation values remain per-record',()=>{
 for(const id of[2710705,2710702,2710704,2710700,2709324,2709186,2710623,2710687,2710625,2710538]){const record=raw.find(r=>r.fdcId===id),portions=declaredPortionsFromDetail(record);assert.ok(portions.some(p=>p.unit==='fl oz'),String(id));assert.ok(portions.every(p=>!p.description.includes('with ice')&&!p.description.includes('NFS')));}
 assert.equal(declaredPortionsFromDetail(raw.find(r=>r.fdcId===174818))[0].gramWeight,27.8);
 assert.equal(declaredPortionsFromDetail(raw.find(r=>r.fdcId===746784))[0].gramWeight,4);
 const syrup=declaredPortionsFromDetail(raw.find(r=>r.fdcId===2710278));assert.deepEqual(syrup.map(p=>p.unit),['tbsp','cup']);assert.ok(Math.abs(gramsFromDeclaredPortion(14.78676478125,'ml',syrup).grams-20)<1e-10);
});
test('description parsing never extracts sizes from bottles, shots, ambiguous or iced portions',()=>{
 for(const portionDescription of['1 fl oz (with ice)','1 fl oz (NFS)','1 bottle (500 ml)','1 shot','1 jigger','1 glass','1/2 bottle','Quantity not specified','0 ml','1 fl oz extra','serving 1.5 fl oz'])assert.deepEqual(declaredPortionsFromDetail({foodPortions:[{gramWeight:30,portionDescription,modifier:'30001',measureUnit:{name:'undetermined'}}]}),[],portionDescription);
});

test('numeric amounts do not make iced or unspecified volume portions eligible',()=>{
 for(const modifier of['with ice','NFS'])assert.deepEqual(declaredPortionsFromDetail({foodPortions:[{amount:1,gramWeight:20,measureUnit:{name:'fl oz'},modifier}]}),[]);
});
