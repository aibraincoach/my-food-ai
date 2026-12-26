// #1816, #1817, #1818: what is counted is what was eaten: a coconut's water, not its shell's weight in flesh; food
// without the shell or bone; and one food once when the photo shows it raw and cooked.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {checkRecord} from '../src/lib/fdc/record-kind.ts';
import {edibleWeightUnknown} from '../src/lib/nutrition/edible-weight.ts';
import {uncountedKind} from '../src/lib/nutrition/uncounted.ts';
import {sharedNutrition,sharedPotMarker} from '../src/lib/nutrition/hot-pot.ts';
import {unavailableRef,parseUnavailable} from '../src/lib/fdc/unavailable.ts';
import {identifyPrompt,identifySchema} from '../src/lib/prompts/index.ts';
import {correctPrompt} from '../src/lib/prompts/spark/correct.ts';
const strong=(name,description)=>checkRecord(name,{description}).strong.filter(reason=>reason.startsWith('coconut-drink'));
test('a coconut that is drunk is never a coconut flesh, milk or oil record',()=>{
 for(const name of ['coconut water','young coconut','Fresh Coconut','green coconuts','fresh coconut juice','young coconut drink','whole young coconut','whole green coconut','fresh young coconut'])for(const record of ['Nuts, coconut meat, raw','Nuts, coconut milk, raw (liquid expressed from grated meat and water)','Oil, coconut','Coconut, dried, shredded'])assert.equal(strong(name,record).length,1,name+' / '+record);
 for(const [name,record] of [['coconut water','Nuts, coconut water (liquid from coconuts)'],['young coconut','Coconut water, unsweetened'],['coconut curry','Nuts, coconut milk, canned'],['coconut rice','Nuts, coconut milk, canned'],['coconut cake','Nuts, coconut meat, raw'],['desiccated coconut','Nuts, coconut meat, dried'],['coconut milk drink','Beverages, coconut milk, sweetened'],['young coconut flesh','Nuts, coconut meat, raw'],['coconut','Nuts, coconut meat, raw'],['coconut cream drink','Nuts, coconut cream, canned'],['coconut cake with lemon water','Nuts, coconut meat, dried']])assert.deepEqual(strong(name,record),[],name+' / '+record);
});
test('food named with its shell or bone has no number until the weight without it is known',()=>{
 for(const name of ['whelks in shell','prawns, shell on','Shell-on shrimp','bone-in chicken thigh','lamb chop on the bone','whole crab','Whole lobster with butter','clams in their shells','oysters on the half shell'])assert.equal(edibleWeightUnknown(name,null),true,name);
 assert.equal(edibleWeightUnknown('whelks',null,'6 whelks in shell'),true);assert.equal(edibleWeightUnknown('chicken wings',null,'骨付き 3本'),true);assert.equal(edibleWeightUnknown('chicken wings',null,'2 wings'),false);
 assert.equal(edibleWeightUnknown('whelks in shell','shell'),false);assert.equal(edibleWeightUnknown('whelks in shell',undefined),false,'typed foods and older answers say nothing about it');
 for(const name of ['shell pasta','pasta shells','taco shells','eggshell-white cake','soft-shell crab','whole soft shell crab','crab meat','boneless chicken','bone broth','whole wheat bread'])assert.equal(edibleWeightUnknown(name,null),false,name);
 assert.deepEqual(parseUnavailable(unavailableRef({code:'edible_weight_unknown',detail:''})),{code:'edible_weight_unknown',detail:''});
});
const meal=(names,caption='',corrections=[])=>({caption,names,corrections});
test('meat seen raw and cooked is counted once, as cooked',()=>{
 for(const [raw,cooked] of [['raw pork belly slab','grilled pork belly'],['raw beef slices','cooked beef'],['Raw thinly sliced beef','Grilled beef slices'],['uncooked chicken pieces','barbecued chicken'],['pork belly (raw)','pork belly, grilled'],['raw pork belly','pan-fried pork belly']]){const context=meal([raw,cooked,'kimchi']);assert.equal(uncountedKind(raw,context),'raw',raw);assert.equal(uncountedKind(cooked,context),null);assert.equal(uncountedKind('kimchi',context),null);}
 for(const names of [['raw cabbage','grilled pork belly'],['raw oysters','grilled oysters'],['raw beef sashimi','grilled beef'],['beef tartare','grilled beef'],['raw beef'],['pork','pork belly'],['raw beef','beef'],['raw onion','fried onion'],['raw pork','grilled pork belly']])for(const name of names)assert.equal(uncountedKind(name,meal(names)),null,names.join(' + '));
});
test('someone who says the raw meat was eaten too gets both',()=>{
 const names=['raw beef slices','grilled beef'];
 for(const text of ['I ate the raw beef too','Had some of it raw','生の牛肉も食べました','生で食べました'])assert.equal(uncountedKind(names[0],meal(names,'',[text])),null,text);
 for(const text of ["I didn't eat the raw beef",'raw beef waiting for the grill','生の牛肉は食べていません','I ate raw cabbage','I had some raw fish','生野菜も食べました','生卵を食べた'])assert.equal(uncountedKind(names[0],meal(names,'',[text])),'raw',text);
 assert.equal(uncountedKind(names[0],meal(names,'I ate the raw beef',["No, I didn't eat the raw one"])),'raw','the last word counts');
});
test('the hot pot rule is the same as before',()=>{
 const context=meal(['pork broth','pork slices'],'hot pot');assert.equal(uncountedKind('pork broth',context),'broth');assert.equal(uncountedKind('pork slices',context),null);
});
test('the raw item stays in the meal as a zero that says why',()=>{
 const row=sharedNutrition('raw',{source_ref:'174032',calories:500});assert.equal(row.calories,0);assert.equal(sharedPotMarker(row.source_ref).kind,'raw');assert.equal(JSON.parse(row.source_ref.slice('shared-pot:v1:'.length)).kind,'sauce','pages opened before this release read only broth and sauce');assert.equal(sharedPotMarker(row.source_ref).original.calories,500);
});
test('the model is told to weigh what is eaten',()=>{
 for(const words of ['weight that is eaten','whole young or green coconut','both raw and cooked'])assert.ok(identifyPrompt.includes(words),words);
 assert.ok(correctPrompt.includes('weight that is eaten'));
 const item=identifySchema.properties.items.items;assert.ok(item.required.includes('inedible_part'));assert.deepEqual(item.properties.inedible_part.enum,['shell','bone','peel','stone','other',null]);
 for(const locale of ['en','ja']){const m=JSON.parse(fs.readFileSync(`messages/${locale}.json`,'utf8'));assert.ok(m.post.countedAsCooked);assert.match(m.nutrition.edibleWeightUnknown,/\{name\}/);}
});
