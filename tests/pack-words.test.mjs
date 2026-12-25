// #2020: what a pack says about its contents decides the food, in any language.
import test from 'node:test';import assert from 'node:assert/strict';
import sharp from 'sharp';
const {parsePack,readPacks}=await import('../src/lib/meta/pack.ts');
const item=(name,more={})=>({name,regionIndex:null,portionText:'1 can',portionGrams:330,confidence:0.9,packed:true,...more});
const photo=new Uint8Array(await sharp({create:{width:200,height:100,channels:3,background:'#c00'}}).jpeg().toBuffer());
const reading=(name,more={})=>({name,amount:null,bottleSizes:[],...more});

test('the words on a pack name the drink; its printed volume replaces the guess',async()=>{
 const got=await readPacks([photo],[item('Coca-Cola'),item('rice',{packed:false})],[],null,null,async()=>reading('cola, no sugar',{amount:{value:325,unit:'ml'}}));
 assert.deepEqual(got.items.map(({name,portionGrams,portionText})=>[name,portionGrams,portionText]),[['cola, no sugar',325,'325 ml'],['rice',330,'1 can']]);assert.equal(got.needsInput,null);
});
test('a meal without a pack makes no extra call and stays as it was',async()=>{
 const items=[item('rice',{packed:undefined}),item('Chablis',{wine:{producer:null}})];
 const got=await readPacks([photo],items,[],null,null,async()=>assert.fail('no call'));assert.equal(got.items,items);
});
test('a pack that can\'t be read never fails or changes the meal',async()=>{
 const got=await readPacks([photo],[item('Coca-Cola')],[],null,null,async()=>{throw Error('model down');});
 assert.equal(got.items[0].name,'Coca-Cola');assert.equal(got.items[0].portionGrams,330);
});
test('only the pack is sent, cut out of the photo with a small margin, never past its edge',async()=>{
 let seen;await readPacks([photo],[item('x',{regionIndex:4})],[{index:4,box:{left:100,top:0,right:200,bottom:100},areaFraction:0.5}],null,null,async([image])=>{seen=await sharp(image).metadata();return reading('x');});
 assert.deepEqual([seen.width,seen.height],[105,100]);
});
test('a pack without a place in the first photo is looked for in every photo',async()=>{
 const second=new Uint8Array([1,2,3]);await readPacks([photo,second],[item('x')],[],null,null,async images=>{assert.deepEqual(images,[photo,second]);return reading('x');});
});
test('the Japanese name follows the pack, or is dropped rather than find the ordinary drink',async()=>{
 const run=async more=>(await readPacks([photo],[item('Coca-Cola',{name_ja:'コーラ'})],[],null,null,async()=>reading('cola, no sugar',more))).items[0].name_ja;
 assert.equal(await run({nameJa:'ゼロコーラ'}),'ゼロコーラ');assert.equal(await run({nameJa:null}),undefined);
 assert.equal((await readPacks([photo],[item('x',{name_ja:'水'})],[],null,null,async()=>reading('x',{nameJa:null}))).items[0].name_ja,'水');
 assert.equal((await readPacks([photo],[item('x')],[],null,null,async()=>reading('y',{nameJa:'水'}))).items[0].name_ja,undefined,'only for a Japanese author');
});
test('part of a pack, or several packs, keep their own amount',async()=>{
 for(const [portionText,portionGrams] of [['2 biscuits',30],['2 cans',600],['half a can',165],['three bottles',500]]){
  const got=await readPacks([photo],[item('x',{portionText,portionGrams})],[],null,null,async()=>reading('x',{amount:{value:330,unit:'ml'}}));assert.equal(got.items[0].portionGrams,portionGrams,portionText);
 }
});
test('a bottle whose size can\'t be read is asked about once, beside the logged meal',async()=>{
 const sizes=async()=>reading('Lager beer',{bottleSizes:[320,620]}),run=(asked,caption,read=sizes)=>readPacks([photo],[item('beer'),item('beer 2')],[],asked,caption,read);
 const got=await run(null,null);assert.deepEqual(got.needsInput,{question:'Which size was the bottle? Lager beer',short:'Clarification needed',options:['320 ml','620 ml']});assert.equal(got.items.length,2);
 const other={question:'Is it tea?',short:'Clarification needed',options:[]};assert.equal((await run(other,null)).needsInput,other,'one question at a time');
 assert.equal((await run(null,'620ml big one')).needsInput,null,'the caption already says');
 assert.equal((await run(null,'大瓶６２０ｍｌ')).needsInput,null,'also in Japanese letters');assert.equal((await run(null,'2 green apples')).needsInput?.options.length,2,'an amount of something else is no size');
 assert.equal((await run(null,null,async()=>reading('b',{amount:{value:320,unit:'ml'},bottleSizes:[320,620]}))).needsInput,null,'the size was read');
});
test('sizes close together, or an unusable reading, ask nothing',()=>{
 const raw={name:'beer',amount:null,bottle_sizes:[330,355]};assert.deepEqual(parsePack(raw).bottleSizes,[]);
 assert.deepEqual(parsePack({...raw,bottle_sizes:[620,320,320.2]}).bottleSizes,[320,620]);
 assert.equal(parsePack({...raw,amount:{value:-1,unit:'ml'}}).amount,null);
 for(const bad of [null,{},{...raw,name:' '},{...raw,name:'a\0b'},{...raw,name:'a\ud800'},{...raw,bottle_sizes:null}])assert.throws(()=>parsePack(bad));
});
