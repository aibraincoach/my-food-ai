import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {COCKTAIL_RECIPES,COCKTAIL_REFERENCES} from '../src/lib/intake/cocktail-recipes.ts';
const review=JSON.parse(readFileSync(new URL('./fixtures/cocktail-approximation-review.json',import.meta.url),'utf8'));
test('every retained stand-in passes ingredient energy and every standard recipe passes reference alcohol within20%',()=>{
 const results=[];
 for(const[name,r]of Object.entries(review.standIns)){
  const pin=COCKTAIL_REFERENCES[name];assert.equal(pin.fdcId,r.fdcId);assert.ok(pin.approximation);
  const energy=r.usdaKcalPer100g*r.gramsPerFlOz/review.flOzMl;
  assert.ok(Math.abs(energy-r.publishedKcalPer100ml)/r.publishedKcalPer100ml<=.2,name+' energy');
 }
 const retained=Object.entries(COCKTAIL_REFERENCES).filter(([,r])=>'approximation'in r).map(([name])=>name).sort();assert.deepEqual(retained,Object.keys(review.standIns).sort(),'no approximation escapes review');
 for(const recipe of COCKTAIL_RECIPES){
  if(!recipe.ingredients.some(i=>review.standIns[i.name]))continue;
  let published=0,estimated=0;const standIns=[];
  for(const i of recipe.ingredients){
   if(!i.alcoholic){if(review.standIns[i.name]){assert.equal(review.standIns[i.name].usdaAlcoholGPer100g,0);assert.equal(review.standIns[i.name].publishedAbvPercent,0);assert.ok(review.standIns[i.name].alcoholAssumption);standIns.push(i.name);}continue;}
   assert.equal(i.unit,'ml');const r=review.standIns[i.name];
   if(r){assert.ok(r.source);published+=i.amount/100*r.publishedAbvPercent*review.ethanolGPerMl;estimated+=i.amount/100*r.usdaAlcoholGPer100g*r.gramsPerFlOz/review.flOzMl;standIns.push(i.name);}
   else{const base=review.commonBaselines[i.name];assert.ok(base,'cited baseline required for '+i.name);assert.ok(base.source);const alcohol=i.amount/100*base.abvPercent*review.ethanolGPerMl;published+=alcohol;estimated+=alcohol;}
  }
  const difference=Math.abs(estimated-published)/published*100;assert.ok(difference<=20,recipe.name+' whole-drink alcohol');results.push({recipe:recipe.name,published,estimated,difference,standIns});
 }
 assert.equal(results.length,8);assert.ok('unavailable'in COCKTAIL_REFERENCES['Sweet red vermouth']);
 console.info(JSON.stringify({label:review.label,results}));
 if(process.env.MFA_REFERENCE_RECEIPT)writeFileSync(process.env.MFA_REFERENCE_RECEIPT,JSON.stringify({label:review.label,results},null,2));
});
