import test from 'node:test';
import assert from 'node:assert/strict';
import {preparedKind,preparedReferenceRefusal,sameReferenceState,UNIVERSAL_DENSITY_CEILING} from '../src/lib/fdc/prepared-reference.ts';
import {closestReferenceEligible} from '../src/lib/fdc/approximate.ts';
import {mextCandidateEligible} from '../src/lib/mext/gate.ts';
import {resolveFoodMatchDetailed,matchFood} from '../src/lib/fdc/match.ts';
import {traceContext} from '../src/lib/trace/context.ts';
const food=(description,energy,dataType='SR Legacy')=>({fdcId:171400,description,dataType,foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:energy}]});
test('SR28 tallow902 remains available; universal910 boundary passes and911 refuses',()=>{
 assert.equal(UNIVERSAL_DENSITY_CEILING,910);
 for(const energy of [902,910])assert.equal(preparedReferenceRefusal('beef tallow',food('Fat, beef tallow',energy)),null);
 assert.equal(preparedReferenceRefusal('beef tallow',food('Fat, beef tallow',911)),'density');
});
test('dry snack forms do not inherit cooked-grain ceilings from their ingredients',()=>{
 for(const name of ['Rice crackers','Rice cakes','Pasta chips','Rice crisps','Rice puffs','Rice cereal bars','Fried pasta-snack!']){
  assert.equal(preparedKind(name),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,450)),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,911)),'density',name);
 }
});
test('compound cooked dishes retain a300 ceiling and side crackers do not exempt soup',()=>{
 for(const [name,description] of [['Curry rice','Rice, curry, cooked'],['Beef stew with rice','Stew, beef']]){
  assert.ok(['cookedGrain','mixedDish'].includes(preparedKind(name)));
  assert.equal(preparedReferenceRefusal(name,food(description,300)),null);
  assert.equal(preparedReferenceRefusal(name,food(description,301)),'density');
 }
 for(const name of ['Soup with rice crackers','Soup and crackers','Soup, rice crackers','Soup & crackers','Salt and pepper soup with crackers']){
  assert.equal(preparedKind(name),'soup',name);
  for(const energy of [201,350])assert.equal(preparedReferenceRefusal(name,food('Soup, prepared',energy)),'density',name);
 }
 assert.equal(preparedKind('Rice crackers and soup'),null);
});
test('record prepared-with-water or reconstituted state passes; dry or future-preparation soup stays refused',()=>{
 for(const type of ['SR Legacy','Branded']){
  for(const description of ['Soup, dry, prepared with water','Soup, dehydrated, reconstituted','Soup, powder, rehydrated','Soup, cooked, served hot'])assert.equal(preparedReferenceRefusal('Soup',food(description,60,type)),null,type+description);
  for(const description of ['Soup, dry','Soup, powder','Soup, dry, add water','Soup, requires preparation','Soup, raw, prepared with water','Soup, not prepared','Soup, unprepared','Soup, not cooked'])assert.notEqual(preparedReferenceRefusal('Soup',food(description,60,type)),null,type+description);
 }
 assert.equal(preparedReferenceRefusal('Soup',food('Soup, served in a bowl',60,'Branded')),'as_eaten_unproved');
});
test('closest raw-produce bowls and salad stay eligible without admitting raw meat for a cooked meal',()=>{
 for(const [name,description] of [['Strawberries','Strawberries, raw'],['Salad','Salad, tossed'],['Salad without dressing','Salad, tossed, without dressing']])assert.equal(closestReferenceEligible(name,food(description,40),{caption:'',names:[name],portionText:'1 bowl'}),true,name);
 assert.equal(sameReferenceState('Salad','Salad, tossed, without dressing','1 bowl'),true);
 assert.equal(closestReferenceEligible('Salad',food('Salad, tossed, without dressing',40),{caption:'',names:['Salad'],portionText:'1 bowl'}),false,'unrequested missing components remain a separate refusal');
 for(const name of ['Chicken','Chicken salad','Cooked strawberries'])assert.equal(closestReferenceEligible(name,food(name.includes('strawberries')?'Strawberries, raw':'Chicken, raw',40),{caption:'',names:[name],portionText:'1 bowl'}),false,name);
 for(const state of ['broiled','pan-browned','simmered','smoked','toasted','microwaved'])assert.equal(closestReferenceEligible(state+' chicken',food('Chicken, '+state,150)),true,state);
});
test('target bowl or plate cannot prove an unqualified reference was cooked',()=>{
 for(const portionText of ['1 bowl','1 plate']){
  const context={caption:'',names:['Smoked chicken'],portionText};
  assert.equal(closestReferenceEligible('Smoked chicken',food('Chicken',150),context),false,portionText);
  assert.equal(closestReferenceEligible('Smoked chicken',food('Chicken, raw',150),context),false,portionText);
  assert.equal(closestReferenceEligible('Chicken salad',food('Chicken salad',150),{...context,names:['Chicken salad']}),false,portionText);
  assert.equal(closestReferenceEligible('Smoked chicken',food('Chicken, smoked',150),context),true,portionText);
  assert.equal(closestReferenceEligible('Strawberries',food('Strawberries, raw',40),{caption:'',names:['Strawberries'],portionText}),true,portionText);
 }
});
test('ingredient and condiment product nouns do not inherit a cooked-dish ceiling',()=>{
 for(const [name,energy] of [['Rice flour',366],['Rice bran oil',884],['Rice cereal',380],['Pasta sauce',50],['Stew meat',150]]){
  assert.equal(preparedKind(name),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,energy)),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,911)),'density',name);
 }
 for(const [name,kind] of [['Rice soup','soup'],['Cooked rice','cookedGrain'],['Cooked rice cereal','cookedGrain'],['Beef stew','mixedDish']])assert.equal(preparedKind(name),kind,name);
});
test('sauce accompaniments and post-comma cooking qualifiers retain dish cohorts',()=>{
 for(const [name,kind,description] of [
  ['Rice in tomato sauce','cookedGrain','Rice, cooked, in tomato sauce'],
  ['Beef stew in tomato sauce','mixedDish','Beef stew, cooked, in tomato sauce'],
  ['Rice cereal, cooked','cookedGrain','Rice cereal, cooked'],
 ]){
  assert.equal(preparedKind(name),kind,name);
  assert.equal(preparedReferenceRefusal(name,food(description,300)),null,name);
  assert.equal(preparedReferenceRefusal(name,food(description,301)),'density',name);
 }
});
test('brewed coffee and tea carry their own preparation evidence',()=>{
 for(const name of ['Coffee','Tea']){
  assert.equal(preparedReferenceRefusal(name,food(name+', brewed',1,'Branded')),null,name);
  assert.notEqual(preparedReferenceRefusal(name,food(name+', dry powder',1,'Branded')),null,name);
 }
});
test('localized gram references share the universal910 fence outside prepared cohorts',()=>{
 for(const energy of [902,910,911])assert.equal(mextCandidateEligible('olive oil','',{identityStatus:'joined',nameEn:'Oil, olive',foodGroup:'14',nutrients:{1008:{value:energy,unitName:'KCAL'}}}),energy<=910);
});
test('empty searchable name returns unavailable without search or model refinement',async()=>{
 let calls=0;const old=globalThis.fetch;globalThis.fetch=async()=>{calls++;throw Error('Unexpected request');};
 try{const result=await traceContext.run({postId:null,traceRows:[]},()=>resolveFoodMatchDetailed({from(){throw Error('Unexpected cache search');}},'!!!','',undefined,{approximate:true}));assert.equal(result.food,null);assert.equal(result.unavailable.code,'no_match');assert.equal(calls,0);}finally{globalThis.fetch=old;}
});

test('dry roasting is a cooking method while separate dry material remains refused',()=>{
 for(const description of ['Nuts, almonds, dry roasted','Nuts, almonds, dry-roasted']){
  assert.equal(preparedReferenceRefusal('Roasted almonds',food(description,600)),null,description);
  assert.equal(closestReferenceEligible('Roasted almonds',food(description,600)),true,description);
 }
 assert.notEqual(preparedReferenceRefusal('Roasted almonds',food('Almonds, dry roasted, dried powder',600)),null);
 assert.equal(mextCandidateEligible('Roasted almonds','',{identityStatus:'joined',nameEn:'Almonds, dry roasted',foodGroup:'05',nutrients:{1008:{value:600,unitName:'KCAL'}}}),true);
});
test('soup dumplings and buns are prepared foods outside the soup-density cohort',()=>{
 for(const name of ['Soup dumplings','Soup bun','Pork soup dumplings with sauce']){
  assert.equal(preparedKind(name),null,name);
  assert.equal(preparedReferenceRefusal(name,food('Dumplings, pork, cooked',350)),null,name);
 }
 assert.equal(preparedKind('Curry puff'),null,'existing puff exemption retained');
 assert.equal(preparedKind('Dumpling soup'),'soup');
 assert.equal(preparedKind('Soup with dumplings'),'soup');
 assert.notEqual(preparedReferenceRefusal('Soup dumplings',food('Dumplings, pork, raw',350)),null);
});
test('exact cooked-food selection requires the same candidate-owned state proof as closest',async()=>{
 const options=['Chicken','Chicken, raw','Chicken, smoked'].map((name,i)=>({...food(name,150),fdcId:i+1}));
 const result=await matchFood('Smoked chicken','',{search:async()=>options,choose:async(_name,_caption,candidates)=>{
  assert.deepEqual(candidates.map(row=>row.fdcId),[3]);return{id:3,query:null,reason:'Own smoked state'};
 }},undefined,{portionText:'1 bowl',caption:'',names:['Smoked chicken']});
 assert.equal(result.food.fdcId,3);
});
test('unusable energy units fail closed even outside prepared cohorts',()=>{
 for(const unitName of [undefined,'','unknown']){
  const candidate={...food('Oil, olive',950),foodNutrients:[{nutrientId:1008,nutrientName:'Energy',unitName,value:950}]};
  assert.equal(preparedReferenceRefusal('Olive oil',candidate),'density');
  assert.equal(closestReferenceEligible('Olive oil',candidate),false);
  assert.equal(mextCandidateEligible('Olive oil','',{identityStatus:'joined',nameEn:'Oil, olive',foodGroup:'14',nutrients:{1008:{value:950,unitName}}}),false);
 }
});

test('dry dish styles and dry aging do not become packaged-material targets',()=>{
 for(const [name,kind,description,energy] of [
  ['Dry curry','mixedDish','Curry, beef, cooked',250],
  ['Wantan mee (dry)','cookedGrain','Egg noodles with pork, cooked',200],
  ['Wantan mee, dry','cookedGrain','Egg noodles with pork, cooked',200],
  ['Wonton mee, dry','cookedGrain','Egg noodles with pork, cooked',200],
  ['Dry-aged ribeye',null,'Beef, ribeye steak, grilled',250],
 ]){
  assert.equal(preparedKind(name),kind,name);
  assert.equal(preparedReferenceRefusal(name,food(description,energy)),null,name);
  assert.equal(closestReferenceEligible(name,food(description,energy)),true,name);
 }
 assert.equal(closestReferenceEligible('Dry curry',food('Curry, dry, cooked',250)),true);
 for(const name of ['Dry curry powder','Instant wantan mee, dry','Dry pasta','Dry almonds'])assert.equal(preparedKind(name),null,name);
 assert.notEqual(preparedReferenceRefusal('Wantan mee (dry)',food('Noodles, dry',350)),null);
});
test('condensed soup needs actual reconstitution while an explicit condensed target stays packaged',()=>{
 for(const type of ['SR Legacy','Branded']){
  assert.notEqual(preparedReferenceRefusal('Soup',food('Soup, condensed',90,type)),null,type);
  assert.equal(preparedReferenceRefusal('Soup',food('Soup, condensed, prepared with water',60,type)),null,type);
  assert.equal(preparedReferenceRefusal('Condensed soup',food('Soup, condensed',90,type)),null,type);
 }
});
test('plain broth cannot price a noodle-soup meal but explicit broth remains broth',()=>{
 for(const name of ['Curry laksa','Ramen','Pho']){
  assert.equal(preparedReferenceRefusal(name,food('Soup, chicken broth',6)),'whole_dish',name);
  assert.equal(closestReferenceEligible(name,food('Soup, chicken broth',6)),false,name);
 }
 assert.equal(preparedReferenceRefusal('Laksa broth',food('Soup, chicken broth',6)),null);
 assert.equal(preparedReferenceRefusal('Curry laksa',food('Coconut curry soup with noodles',100)),null);
});
test('rice cereal confections do not inherit a cooked-grain ceiling',()=>{
 for(const name of ['Rice Krispies treat','Rice crispy treats','Rice cereal treats']){
  assert.equal(preparedKind(name),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,400)),null,name);
  assert.equal(preparedReferenceRefusal(name,food(name,911)),'density',name);
 }
});


test('concentrated targets retain packaged state instead of diluted soup nutrition',()=>{
 for(const name of ['Concentrated soup','Soup concentrate','Condensed soup']){
  assert.equal(preparedKind(name),null,name);
  assert.equal(sameReferenceState(name,'Soup, prepared'),false,name);
  assert.equal(sameReferenceState(name,'Soup, concentrated'),true,name);
  assert.equal(closestReferenceEligible(name,food('Soup, prepared',60)),false,name);
 }
 assert.equal(sameReferenceState('Soup','Soup, concentrated'),false);
 assert.equal(sameReferenceState('Soup','Soup, concentrated, reconstituted'),true);
 assert.equal(sameReferenceState('Soup','Soup, concentrate, prepared with water'),true);
});


test('exact concentrated soup choice excludes diluted and unqualified references',async()=>{
 for(const name of ['Concentrated soup','Soup concentrate','Condensed soup']){
  const options=['Soup, prepared','Soup','Soup, concentrated','Soup, concentrated, reconstituted'].map((description,i)=>({...food(description,60),fdcId:i+1}));
  const result=await matchFood(name,'',{search:async()=>options,choose:async(_name,_caption,candidates)=>{
   assert.deepEqual(candidates.map(row=>row.fdcId),[3],name);
   return{id:3,query:null,reason:'Own concentrated state'};
  }});
  assert.equal(result.food.fdcId,3,name);
 }
});
