// Run: node --import tsx --test tests/removal-hand-edits.test.mjs
// #1987: taking a correction or a photo back must not undo what the person changed by hand on the meal itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {createRequire} from 'node:module';
const recompute=createRequire(import.meta.url)('../src/lib/worker/jobs/recompute.ts').default;
// One transaction writes one revision: its rows, and any reply, share a timestamp.
const at=minute=>`2026-11-02T00:${String(minute).padStart(2,'0')}:00+00:00`;
const nutrition=(id,grams,perGram=1,ref='123')=>({post_item_id:id,calories:grams*perGram,protein_g:grams/10,carbs_g:grams/5,fat_g:grams/20,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],source_ref:ref,food_category:'baked products'});
const food=(id,name,grams,minute,{perGram=1,ref='123',...changes}={})=>({id,name,source:'model',portion_grams:grams,portion_text:`${grams} g`,created_at:at(minute),superseded_at:null,not_eaten_grams:null,not_eaten_calories:null,not_eaten_count_text:null,gtin:null,box:null,mask_path:null,supersedes:null,item_nutrition:nutrition(id,grams,perGram,ref),...changes});
const typed=(id,name,grams,minute,changes={})=>food(id,name,grams,minute,{source:'user',...changes});
const until=minute=>({superseded_at:at(minute)});
const said=(id,body,minute,removed=null)=>({id,body,author:'user',created_at:at(minute),reverted_at:removed===null?null:at(removed)});
const reply=(minute,body='Consumed.')=>({id:`reply-${minute}`,body,author:'model',created_at:at(minute),reverted_at:null});
const halve=items=>items.map((item,index)=>({name:item.name,portion_text:`${item.portion_grams/2} g`,portion_grams:item.portion_grams/2,region_index:index,keep:null}));

async function rebuild({rows,comments,answers={},payload={reason:'correction_reverted',comment_id:'removed'},base=null,foodIds=[],photos=[],remaining=20}){
 const calls={corrections:[],lookups:0,saved:null,error:null,stopped:null};
 const priorFetch=globalThis.fetch,priorKey=process.env.MODEL_API_KEY;process.env.MODEL_API_KEY='fixture';
 globalThis.fetch=async(_input,init)=>{
  let body={};try{body=JSON.parse(init?.body??'{}');}catch{}
  if(!body.model)return new Response(null,{status:201});
  let result;
  if(body.text?.format?.name==='correct'){
   const input=JSON.parse(body.input[0].content[0].text);calls.corrections.push(input);
   result={items:(answers[input.pending_messages[0].id]??halve)(input.items),reply:'Updated the meal.',needs_input:null};
  }else if(body.text?.format?.name==='search_query'){calls.lookups++;throw Error('A food was looked up again');}
  else result={matches_meal:true,clear_photo:true,items:[{index:0,remaining_grams:remaining,total_count:null,remaining_count:null,unit:null}]};
  return Response.json({id:'fixture-model',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(result)}]}]});
 };
 const current=rows.filter(row=>!row.superseded_at);
 const db=createClient('http://127.0.0.1:1','fixture',{auth:{persistSession:false},global:{fetch:async(input,init)=>{
  const url=new URL(input),path=url.pathname;
  if(path.endsWith('/current_post_items'))return Response.json(current.map(row=>({...row,item_nutrition:undefined})));
  if(path.endsWith('/item_nutrition'))return Response.json(current.map(row=>row.item_nutrition).filter(Boolean));
  if(path.endsWith('/post_items'))return Response.json(rows.filter(row=>url.searchParams.get('source')!=='eq.model'||row.source==='model'));
  if(path.endsWith('/post_comments'))return Response.json(url.searchParams.has('or')?[]:comments);
  if(path.endsWith('/post_media'))return Response.json(url.searchParams.get('not_eaten')==='eq.true'?photos:foodIds.map(id=>({id,storage_path:`owner/post/${id}.jpg`})));
  if(path.endsWith('/posts'))return Response.json({user_id:'owner',caption:'Meal',analysis_initialized_at:at(0),removal_analysis_base:base});
  if(path.endsWith('/jobs'))return Response.json(photos.map(photo=>({id:`job-${photo.id}`,created_at:at(photo.read??0),finished_at:at(photo.read??0),payload:{remainder_photo_id:photo.id,remainder_applied:true}})));
  if(path.includes('/storage/'))return new Response(new Uint8Array([1]),{headers:{'Content-Type':'image/jpeg'}});
  if(path.endsWith('/persist_food_removal_rebuild')){calls.saved=JSON.parse(init.body);return Response.json({message:'fixture captured atomic save',code:'PT409'},{status:409});}
  if(path.endsWith('/persist_removal_stopped')){calls.stopped=JSON.parse(init.body);return Response.json({message:'fixture captured the kept meal',code:'PT409'},{status:409});}
  throw Error(`Unexpected fixture request ${path}`);
 }}});
 try{await assert.rejects(recompute(db,{id:'job',post_id:'post',payload}),error=>{calls.error=error.message;return true;});return calls;}
 finally{globalThis.fetch=priorFetch;if(priorKey===undefined)delete process.env.MODEL_API_KEY;else process.env.MODEL_API_KEY=priorKey;}
}
const meal=calls=>{assert.ok(calls.saved,`nothing was saved: ${calls.error}`);return Object.fromEntries(calls.saved.p_items.map(row=>[row.name,[row.portion_grams,Math.round(row.nutrition.calories)]]));};
const kept=(calls,why,correction)=>{assert.equal(calls.saved,null,`${why}: the meal must be kept as it is`);assert.deepEqual(calls.stopped?.p_message,{code:'removalStopped',values:{correction}},`${why}: the person must be told`);};

test('an amount typed before a correction stays when that correction is removed; only the edited food changes',async()=>{
 const calls=await rebuild({
  rows:[food('toast','Toast',400,0,until(1)),food('egg','Egg',100,0,until(3)),typed('typed','Toast',250,1,{supersedes:'toast',...until(3)}),
   food('toast2','Toast',125,3,{supersedes:'typed'}),food('egg2','Egg',50,3,{supersedes:'egg'})],
  comments:[reply(0),said('removed','Halve it.',2,4),reply(3)]});
 assert.deepEqual(meal(calls),{Toast:[250,250],Egg:[100,100]});
});
test('an amount typed after a correction wins over it, also when the correction is removed',async()=>{
 const calls=await rebuild({
  rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),typed('typed','Toast',250,3,{supersedes:'half'})],
  comments:[reply(0),said('removed','Halve it.',1,4),reply(2)]});
 assert.deepEqual(meal(calls),{Toast:[250,250]});
});
test('a kept correction before the typed amount never halves it; one after it halves it once',async()=>{
 const before=await rebuild({
  rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),typed('typed','Toast',250,3,{supersedes:'half',...until(5)}),food('last','Toast',125,5,{supersedes:'typed'})],
  comments:[reply(0),said('kept','Halve it.',1),reply(2),said('removed','Halve it again.',4,6),reply(5)]});
 assert.deepEqual(before.corrections.map(input=>input.items[0].portion_grams),[400]);assert.deepEqual(meal(before),{Toast:[250,250]});
 const after=await rebuild({
  rows:[food('first','Toast',400,0,until(1)),typed('typed','Toast',250,1,{supersedes:'first',...until(3)}),food('half','Toast',125,3,{supersedes:'typed',...until(5)}),food('last','Toast',62.5,5,{supersedes:'half'})],
  comments:[reply(0),said('kept','Halve it.',2),reply(3),said('removed','Halve it again.',4,6),reply(5)]});
 assert.deepEqual(after.corrections.map(input=>input.items[0].portion_grams),[250]);assert.deepEqual(meal(after),{Toast:[125,125]});
});
test('a renamed food keeps the numbers it got then and is not looked up again; the removed halving is undone',async()=>{
 const calls=await rebuild({
  rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),typed('rye','Rye bread',200,3,{supersedes:'half',perGram:2,ref:'777'})],
  comments:[reply(0),said('removed','Halve it.',1,4),reply(2)]});
 assert.deepEqual(meal(calls),{'Rye bread':[400,800]});assert.equal(calls.saved.p_items[0].nutrition.source_ref,'777');assert.equal(calls.lookups,0);
});
test('an edit whose numbers arrived with the next edit is replayed with those numbers',async()=>{
 const calls=await rebuild({
  rows:[food('first','Toast',400,0,until(1)),typed('rye','Rye bread',400,1,{supersedes:'first',item_nutrition:null,...until(2)}),typed('rye2','Rye bread',300,2,{supersedes:'rye',perGram:2,ref:'777',...until(4)}),food('last','Rye bread',150,4,{supersedes:'rye2',perGram:2,ref:'777'})],
  comments:[reply(0),said('removed','Halve it.',3,5),reply(4)]});
 assert.deepEqual(meal(calls),{'Rye bread':[300,600]});
});
test('a food added by hand stays and a food removed by hand stays away',async()=>{
 const calls=await rebuild({
  rows:[food('toast','Toast',400,0,until(4)),food('egg','Egg',100,0,until(1)),typed('jam','Jam',30,2,{perGram:3,ref:'55',...until(4)}),
   food('toast2','Toast',200,4,{supersedes:'toast'}),food('jam2','Jam',15,4,{supersedes:'jam',perGram:3,ref:'55'})],
  comments:[reply(0),said('removed','Halve it.',3,5),reply(4)]});
 assert.deepEqual(meal(calls),{Toast:[400,400],Jam:[30,90]});
});
test('a corrected product keeps its pack amount and numbers exactly',async()=>{
 const bar=()=>({gtin:'00000000000017',ref:'barcode-own:00000000000017',perGram:5});
 const calls=await rebuild({
  rows:[food('first','Snack bar',100,0,{...bar(),...until(1)}),typed('pack','Oat bar',43,1,{...bar(),supersedes:'first',...until(3)}),food('last','Oat bar',21.5,3,{...bar(),supersedes:'pack'})],
  comments:[reply(0),said('removed','Halve it.',2,4),reply(3)]});
 assert.deepEqual(meal(calls),{'Oat bar':[43,215]});assert.equal(calls.saved.p_items[0].gtin,'00000000000017');
});
test('servings changed by hand still scale every food',async()=>{
 const calls=await rebuild({
  rows:[food('toast','Toast',400,0,until(1)),food('egg','Egg',100,0,until(1)),typed('t2','Toast',800,1,{supersedes:'toast',...until(3)}),typed('e2','Egg',200,1,{supersedes:'egg',...until(3)}),
   food('t3','Toast',400,3,{supersedes:'t2'}),food('e3','Egg',100,3,{supersedes:'e2'})],
  comments:[reply(0),reply(1,'Servings changed from 1 to 2. Every item and the totals were scaled to match.'),said('removed','Halve it.',2,4),reply(3)]});
 assert.deepEqual(meal(calls),{Toast:[800,800],Egg:[200,200]});
});
test('a food that came only from the removed correction goes, with the amount typed on it',async()=>{
 const calls=await rebuild({
  rows:[food('toast','Toast',400,0,until(2)),food('toast2','Toast',400,2,{supersedes:'toast'}),food('jam','Jam',30,2,until(3)),typed('jam2','Jam',50,3,{supersedes:'jam'})],
  comments:[reply(0),said('removed','There was jam too.',1,4),reply(2)]});
 assert.deepEqual(meal(calls),{Toast:[400,400]});
});
test('an amount typed on a food from a kept correction is replayed on that food',async()=>{
 const calls=await rebuild({answers:{kept:()=>[{name:'Toast',portion_text:'100 g',portion_grams:100,region_index:0,keep:null}]},
  rows:[food('first','Toast',400,0,until(2)),food('second','Toast',100,2,{...until(3)}),typed('typed','Toast',150,3,{supersedes:'second',...until(5)}),food('last','Toast',75,5,{supersedes:'typed'})],
  comments:[reply(0),said('kept','It was one slice.',1),reply(2),said('removed','Halve it.',4,6),reply(5)]});
 assert.deepEqual(meal(calls),{Toast:[150,150]});
});
test('two foods with one name and no shared history: the rebuild stops instead of guessing',async()=>{
 const calls=await rebuild({
  rows:[food('a','Toast',400,0,until(2)),food('b','Toast',100,0,until(2)),food('c','Toast',300,2,until(3)),typed('typed','Toast',250,3,{supersedes:'c'})],
  comments:[reply(0),said('removed','One bigger slice.',1,4),reply(2)]});
 kept(calls,'the typed 250 g fits either slice','One bigger slice.');
});
test('one food corrected into two of the same name: an amount typed on one of them is never put on the whole',async()=>{
 const calls=await rebuild({
  rows:[food('first','Toast',400,0,until(2)),food('one','Toast',60,2,until(3)),food('two','Toast',80,2),typed('typed','Toast',90,3,{supersedes:'one'})],
  comments:[reply(0),said('removed','It was two slices.',1,4),reply(2)]});
 kept(calls,'90 g was one slice','It was two slices.');
});

test('after an operator re-match, a hand-edited food is still in the meal when a later correction is removed',async()=>{
 const calls=await rebuild({
  rows:[food('toast','Toast',400,0,until(1)),food('egg','Egg',100,0,until(2)),typed('typed','Toast',250,1,{supersedes:'toast',...until(2)}),
   typed('copy1','Toast',250,2,{perGram:2,ref:'456',...until(4)}),food('copy2','Egg',100,2,{perGram:2,ref:'457',...until(4)}),
   food('t','Toast',125,4,{supersedes:'copy1'}),food('e','Egg',50,4,{supersedes:'copy2'})],
  comments:[reply(0),said('removed','Halve it.',3,5),reply(4)]});
 assert.deepEqual(meal(calls),{Toast:[250,500],Egg:[100,200]});
});
test('after an operator re-analysis that asked a question, the rebuild starts from the re-analysed rows',async()=>{
 const calls=await rebuild({
  rows:[food('first','Toast',400,0,until(1)),food('again','Toast',300,2,until(4)),food('last','Toast',150,4,{supersedes:'again'})],
  comments:[reply(0),reply(2,'Was this white or brown bread?'),said('removed','Halve it.',3,5),reply(4)]});
 assert.deepEqual(meal(calls),{Toast:[300,300]});
});
test('a meal made from a product or a copy goes back to its own first rows',async()=>{
 const calls=await rebuild({
  rows:[typed('own','Yoghurt',150,0,until(2)),food('last','Yoghurt',75,2,{supersedes:'own'})],
  comments:[said('removed','I ate half.',1,3),reply(2)]});
 assert.deepEqual(meal(calls),{Yoghurt:[150,150]});
});

const base=(...rows)=>({food_photo_ids:['one'],rows:rows.map(([name,grams])=>({name,portion_text:`${grams} g`,portion_grams:grams,box:null,mask_path:null,nutrition:nutrition(name,grams)}))});
const twoPhotos=[food('toast','Toast',400,0,until(1)),food('soup','Soup',300,0,until(2)),typed('t2','Toast',250,1,{supersedes:'toast'}),typed('s2','Soup',200,2,{supersedes:'soup'})];
test('after a food photo is removed, edits to foods still in the photos stay and edits to the others go',async()=>{
 const calls=await rebuild({rows:twoPhotos,comments:[reply(0)],base:base(['Toast',390]),foodIds:['one'],payload:{reason:'media_removed'}});
 assert.deepEqual(meal(calls),{Toast:[250,250]});
});
test('after a food photo is removed, an edited food that may only have a new name stops the rebuild',async()=>{
 kept(await rebuild({rows:twoPhotos,comments:[reply(0)],base:base(['Toast',390],['Broth',280]),foodIds:['one'],payload:{reason:'media_removed'}}),'Soup may now be called Broth',null);
});
test('removing the leftovers photo keeps the typed amount',async()=>{
 const calls=await rebuild({payload:{reason:'media_removed'},
  rows:[food('first','Toast',400,0,until(1)),typed('typed','Toast',250,1,{supersedes:'first',...until(3)}),food('eaten','Toast',230,3,{supersedes:'typed',not_eaten_grams:20,not_eaten_calories:20})],
  comments:[reply(0),reply(3)]});
 assert.deepEqual(meal(calls),{Toast:[250,250]});assert.equal(calls.saved.p_items[0].not_eaten_grams,null);
});
test('an amount typed before the leftovers photo is reduced by it; one typed after is the amount eaten',async()=>{
 const photos=[{id:'left',storage_path:'owner/post/9.jpg'}];
 const before=await rebuild({photos,rows:[food('first','Toast',400,0,until(1)),typed('typed','Toast',250,1,{supersedes:'first',...until(3)}),food('half','Toast',125,3,{supersedes:'typed',...until(4)}),food('eaten','Toast',105,4,{supersedes:'half',not_eaten_grams:20,not_eaten_calories:20})],
  comments:[reply(0),said('removed','Halve it.',2,5),reply(3),reply(4)]});
 assert.deepEqual(meal(before),{Toast:[230,230]});
 const after=await rebuild({photos,rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),food('eaten','Toast',180,3,{supersedes:'half',not_eaten_grams:20,not_eaten_calories:20,...until(4)}),typed('typed','Toast',150,4,{supersedes:'eaten',not_eaten_grams:20,not_eaten_calories:20})],
  comments:[reply(0),said('removed','Halve it.',1,5),reply(2),reply(3)]});
 assert.deepEqual(meal(after),{Toast:[150,150]});assert.equal(after.saved.p_items[0].not_eaten_grams,20);
});
const eaten={not_eaten_grams:20,not_eaten_calories:20};
test('after a leftovers photo: the newest of two typed amounts wins, and a food added by hand is never put through that photo',async()=>{
 const photos=[{id:'left',storage_path:'owner/post/9.jpg',read:3}];
 // The database copies the leftovers mark to every row that replaces a marked one; a food added by hand has none.
 const calls=await rebuild({photos,rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),food('eaten','Toast',180,3,{supersedes:'half',...eaten,...until(4)}),
   typed('one','Toast',150,4,{supersedes:'eaten',...eaten,...until(5)}),typed('two','Toast',90,5,{supersedes:'one',...eaten}),typed('jam','Jam',30,6,{perGram:3,ref:'55',...until(7)}),typed('jam2','Jam',40,7,{supersedes:'jam',perGram:3,ref:'55'})],
  comments:[reply(0),said('removed','Halve it.',1,8),reply(2),reply(3)]});
 assert.deepEqual(meal(calls),{Toast:[90,90],Jam:[40,120]});
});
test('an amount typed between two leftovers photos: the meal is kept, the second photo is not lost',async()=>{
 const photos=[{id:'left',storage_path:'owner/post/8.jpg',read:3},{id:'left2',storage_path:'owner/post/9.jpg',read:5}];
 kept(await rebuild({photos,rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),food('eaten','Toast',180,3,{supersedes:'half',...eaten,...until(4)}),
   typed('typed','Toast',150,4,{supersedes:'eaten',...eaten,...until(5)}),food('less','Toast',100,5,{supersedes:'typed',not_eaten_grams:70})],
  comments:[reply(0),said('removed','Halve it.',1,6),reply(2),reply(3),reply(5)]}),'150 g was eaten before the second photo','Halve it.');
});
test('servings changed after a food was left whole keep it at nothing, not unknown',async()=>{
 const photos=[{id:'left',storage_path:'owner/post/9.jpg',read:3}],whole={not_eaten_grams:200,not_eaten_calories:200};
 const calls=await rebuild({photos,remaining:400,rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first',...until(3)}),food('none','Toast',0,3,{supersedes:'half',...whole,...until(4)}),typed('two','Toast',0,4,{supersedes:'none',...whole})],
  comments:[reply(0),said('removed','Halve it.',1,6),reply(2),reply(3),reply(4,'Servings changed from 1 to 2. Every item and the totals were scaled to match.')]});
 assert.deepEqual(meal(calls),{Toast:[0,0]});assert.equal(calls.saved.p_items[0].nutrition.calories,0);
});
test('another record chosen right after an edit that has no numbers yet is kept',async()=>{
 const calls=await rebuild({rows:[food('first','Toast',400,0,until(1)),typed('a','Toast',300,1,{supersedes:'first',item_nutrition:null,...until(2)}),typed('b','Toast',300,2,{supersedes:'a',perGram:2,ref:'777',...until(4)}),food('last','Toast',150,4,{supersedes:'b',perGram:2,ref:'777'})],
  comments:[reply(0),said('removed','Halve it.',3,5),reply(4)]});
 assert.deepEqual(meal(calls),{Toast:[300,600]});
});
test('the last food removed by hand right after another edit stays removed',async()=>{
 const {handEdits}=await import('../src/lib/worker/hand-edits.ts'),soon=at(2).replace(':00+',':00.700+');
 const rows=[food('egg','Egg',100,0,until(2)),food('toast','Toast',400,0,{superseded_at:soon})],note=handEdit=>[reply(0),{...reply(2,'Removed Egg.'),...(handEdit?{handEdit}:{})}];
 assert.deepEqual(handEdits(rows,note(true),at(0),true).steps.map(step=>[step.kind,step.prior.name]),[['remove','Egg'],['remove','Toast']]);
 assert.deepEqual(handEdits(rows,note(false),at(0),true).steps.length,0,'a rebuild that left nothing is no removal by hand');
});
test('a second removal still knows the edits, and does not take the first rebuild for foods removed by hand',async()=>{
 // The first rebuild stamps the old rows just after it writes the new ones.
 const just=minute=>({superseded_at:at(minute).replace(':00+',':00.004+')});
 const calls=await rebuild({
  rows:[food('toast','Toast',400,0,until(1)),food('egg','Egg',100,0,until(3)),typed('typed','Toast',250,1,{supersedes:'toast',...until(3)}),
   food('t2','Toast',125,3,{supersedes:'typed',...until(6)}),food('e2','Egg',50,3,{supersedes:'egg',...until(6)}),
   food('t3','Toast',62.5,6,{supersedes:'t2',...just(8)}),food('e3','Egg',25,6,{supersedes:'e2',...just(8)}),
   food('t4','Toast',125,8,{supersedes:'t3'}),food('e4','Egg',50,8,{supersedes:'e3',...until(9)}),typed('e5','Egg',70,9,{supersedes:'e4'})],
  comments:[reply(0),said('removed','Halve it.',2,10),reply(3),said('second','Halve it again.',5,7),reply(6),reply(8)]});
 assert.deepEqual(meal(calls),{Toast:[250,250],Egg:[70,70]});
});
test('a meal with no hand edit rebuilds as before',async()=>{
 const calls=await rebuild({rows:[food('first','Toast',400,0,until(2)),food('half','Toast',200,2,{supersedes:'first'})],comments:[reply(0),said('removed','Halve it.',1,3),reply(2)]});
 assert.deepEqual(meal(calls),{Toast:[400,400]});
});

test('the note is written in both languages, for a correction and for a photo',async()=>{
 const {formatCommentMessage}=await import('../src/lib/posts/comment-message.ts'),{nutritionTranslator}=await import('../src/i18n/nutrition.ts');
 const say=(correction,locale)=>formatCommentMessage({code:'removalStopped',values:{correction}},nutritionTranslator(locale),locale);
 assert.match(say('Halve it.','en'),/"Halve it\." was not removed.*The meal is unchanged\./);assert.match(say('半分にして','ja'),/修正「半分にして」は取り消せませんでした/);
 assert.match(say(null,'en'),/^The photo change was saved, but the foods and amounts were not changed/);assert.match(say(null,'ja'),/^写真の変更は保存しましたが/);
});
