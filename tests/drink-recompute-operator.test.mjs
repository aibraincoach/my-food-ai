import test from 'node:test';import assert from 'node:assert/strict';
import{planRecompute,mutationSql,digest,canonical}from'../scripts/drink-recompute/service.ts';
const nutrient={nutrientId:1008,nutrientName:'Energy',unitName:'KCAL',value:42};
function meal(){return{post:{id:'00000000-0000-0000-0000-000000000001',status:'ready',render_time_zone:'UTC',deleted_at:null,active_job_id:null,eaten_at:'2026-12-01T00:00:00+00:00'},comments:[],items:[{item:{id:'00000000-0000-0000-0000-000000000002',post_id:'00000000-0000-0000-0000-000000000001',name:'Cola',portion_text:'330 ml',portion_grams:330,source:'model',supersedes:null,gtin:null},nutrition:{post_item_id:'00000000-0000-0000-0000-000000000002',calories:138.6,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:'174852',food_category:'soft drinks',record_description:'Cola',record_data_type:'SR Legacy',resolution:null},cache:{kind:'fdc-detail-v2',fdcId:174852,declaredPortionFormat:2,payload:{fdcId:174852,description:'Cola',dataType:'SR Legacy',foodCategory:'soft drinks',nutrients:[[nutrient.nutrientId,nutrient.nutrientName,nutrient.unitName,nutrient.value]],declaredPortions:[{unit:'ml',amount:100,gramWeight:104,description:'100 ml'}]}}}],intake:[{id:'intake',source:'item',post_item_id:'00000000-0000-0000-0000-000000000002',kind:'water',amount:330,ml:330,label:'Cola',logged_at:'2026-12-01T00:00:00+00:00'}]};}
test('declared density changes grams/nutrients without changing explicit volume or provenance',()=>{const m=meal(),before=digest(m),p=planRecompute([m]),c=p.meals[0].changes[0];assert.equal(c.grams,343.2);assert.equal(c.after.calories,144.144);assert.equal(c.after.source_ref,c.before.source_ref);assert.equal(p.meals[0].drinks[0].ml,330);assert.equal(digest(m),before);});
for(const [name,change]of Object.entries({massOnly:m=>m.items[0].item.portion_text='330 g',correction:m=>m.comments.push({author:'user',reverted_at:null}),pinned:m=>m.items[0].item.supersedes='old',measured:m=>m.items[0].item.source='user',package:m=>m.items[0].item.gtin='123',leftovers:m=>m.items[0].item.not_eaten_grams=10,noPair:m=>m.items[0].cache.payload.declaredPortions=[],wrongRecord:m=>m.items[0].cache.payload.fdcId=12,sheet:m=>m.intake[0].source='sheet',missingLink:m=>m.intake=[]}))test(name+' is preserved',()=>{const m=meal();change(m);assert.equal(planRecompute([m]).meals.length,0);});
test('food mentioning coffee is excluded',()=>{const m=meal();m.items[0].item.name='Coffee cake';m.items[0].nutrition.food_category='baked products';assert.equal(planRecompute([m]).meals.length,0);});
test('bounded plan refuses more than100 changes',()=>assert.throws(()=>planRecompute(Array.from({length:101},()=>meal())),/CHANGE_LIMIT/));
test('SQL uses0110, complete before/after fences, synchronous intake and no queued worker',()=>{const p=planRecompute([meal()]);for(const restore of[false,true]){const sql=mutationSql(p,restore);assert.match(sql,/persist_recomputed_quantities\(pid,j,expected_items,nutrition,quantities\)/);assert.match(sql,/sync_item_drinks/);assert.match(sql,/SNAPSHOT_CONFLICT/);assert.match(sql,/READBACK_MISMATCH/);assert.match(sql,/delete from public.jobs where id=j/);assert.ok(sql.indexOf('SNAPSHOT_CONFLICT')<sql.indexOf('insert into public.jobs'));assert.ok(sql.indexOf('READBACK_MISMATCH')<sql.indexOf('commit;'));}assert.notEqual(mutationSql(p),mutationSql(p,true));});
test('SQL literals cannot escape through caption or supplier names',()=>{const m=meal();m.post.caption="O'Brien $operator$";const sql=mutationSql(planRecompute([m]));assert.match(sql,/O''Brien/);const tag=sql.match(/do (\$drink_[a-f0-9]+\$) declare/)[1];assert.equal(sql.split(tag).length,3,'data cannot terminate the DO block');});
test('count CLI uses private exclusive output and wrong reviewed hash refuses before DB transport',async()=>{
 const fs=await import('node:fs/promises'),os=await import('node:os'),path=await import('node:path'),{spawnSync}=await import('node:child_process');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'drink-recompute-scripted-'));
 try{
  const bin=path.join(root,'bin');await fs.mkdir(bin);const marker=path.join(root,'called');
  await fs.writeFile(path.join(bin,'psql'),`#!/usr/bin/node\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)},'called');require('node:fs').readFileSync(0,'utf8');console.log(${JSON.stringify(JSON.stringify({readyMealCount:1,meals:[meal()]}))});`,{mode:0o700});
  const invoke=args=>spawnSync(process.execPath,['--import','./scripts/lib/server-only.mjs','--import','tsx','scripts/drink-recompute/cli.ts',...args],{encoding:'utf8',timeout:8000,env:{...process.env,PATH:bin+':'+process.env.PATH,PGHOST:'127.0.0.1',PGPORT:'1',PGDATABASE:'scripted_only',PGUSER:'scripted_only'}});
  const out=path.join(root,'count');const counted=invoke(['count',out]);assert.equal(counted.status,0,counted.stderr);
  assert.equal((await fs.stat(out)).mode&0o777,0o700);const plan=path.join(out,'plan.private.json');assert.equal((await fs.stat(plan)).mode&0o777,0o600);
  await fs.unlink(marker);
  const denied=invoke(['apply',plan,'wrong',path.join(root,'denied')]);assert.equal(denied.status,1);await assert.rejects(fs.stat(marker),{code:'ENOENT'});
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(root,'denied','FAILED.json'),'utf8')),{pass:false,phase:'apply',commitState:'BEFORE_TRANSPORT',errorCode:'APPROVAL_HASH_MISMATCH'});
  const collision=invoke(['count',out]);assert.notEqual(collision.status,0);await assert.rejects(fs.stat(marker),{code:'ENOENT'});
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('native ml-basis record with a declared pair keeps known nutrition intact',()=>{const m=meal();m.items[0].cache.payload.dataType='Branded';m.items[0].cache.payload.servingSizeUnit='ml';m.items[0].nutrition.record_data_type='Branded';const original=digest(m);const p=planRecompute([m]);assert.equal(p.meals.length,0);assert.equal(p.excluded.native_ml_basis,1);assert.equal(m.items[0].nutrition.calories,138.6);assert.equal(digest(m),original);});
test('fractional retained total is exact for mass, intake keeps its established integer rounding',()=>{const m=meal();m.items[0].item.portion_text='330.5 ml';m.intake[0].ml=m.intake[0].amount=331;const p=planRecompute([m]);assert.ok(Math.abs(p.meals[0].changes[0].grams-343.72)<1e-10);assert.equal(p.meals[0].drinks[0].ml,331);});
test('package text is not an unambiguous total volume',()=>{const m=meal();m.items[0].item.portion_text='2 bottles of 330 ml';assert.equal(planRecompute([m]).meals.length,0);});

test('canonical plan digest uses code-unit order and matches its JSON serialization',()=>{
 const original=String.prototype.localeCompare;String.prototype.localeCompare=()=>{throw Error('Locale collation is not a hash contract');};
 try{assert.equal(canonical({'ä':3,a:1,Z:2}),'{'+'"Z":2,"a":1,"ä":3}');const value={z:undefined,a:[undefined,,{ignored:undefined,present:null}],nested:{β:1,A:2}};assert.equal(canonical(value),canonical(JSON.parse(JSON.stringify(value))));assert.equal(digest(value),digest(JSON.parse(JSON.stringify(value))));}finally{String.prototype.localeCompare=original;}
});
test('nested scaled micronutrient overflow refuses the plan without changing original facts',()=>{
 const m=meal();m.items[0].cache.payload.nutrients.push([1106,'Vitamin A','UG',1e308]);const before=digest(m);
 assert.throws(()=>planRecompute([m]),/INVALID_NUTRITION/);assert.equal(digest(m),before);assert.equal(m.items[0].nutrition.calories,138.6);
});

for(const field of ['fibre_g','sugar_g'])for(const value of [0,12])test(`missing fresh ${field} refuses stored known ${value} without mutation`,()=>{
 const m=meal();m.items[0].nutrition[field]=value;const before=digest(m),plan=planRecompute([m]);
 assert.equal(plan.meals.length,0);assert.equal(plan.excluded.missing_known_nutrient,1);assert.equal(digest(m),before);
});
for(const value of [0,12])test(`missing fresh micronutrient refuses stored known ${value}`,()=>{
 const m=meal();m.items[0].nutrition.micronutrients=[{nutrientId:1057,value,basis:'portion'}];const before=digest(m),plan=planRecompute([m]);
 assert.equal(plan.meals.length,0);assert.equal(plan.excluded.missing_known_nutrient,1);assert.equal(digest(m),before);
});
test('complete fresh authority still rescales known totals while unknown-to-unknown remains allowed',()=>{
 const m=meal();m.items[0].nutrition.fibre_g=12;m.items[0].nutrition.micronutrients=[{nutrientId:1057,value:0,unitName:'MG',basis:'portion'}];
 m.items[0].cache.payload.nutrients.push([1079,'Fibre','G',5],[1057,'Caffeine','MG',5]);
 const plan=planRecompute([m]);assert.equal(plan.meals.length,1);const after=plan.meals[0].changes[0].after;
 assert.equal(after.fibre_g,17.16);assert.equal(after.micronutrients.find(row=>row.nutrientId===1057).value,17.16);assert.equal(after.sugar_g,null);
});

test('a changed micronutrient unit cannot silently replace the retained known measurement',()=>{
 const m=meal();m.items[0].nutrition.micronutrients=[{nutrientId:1057,value:12,unitName:'UG',basis:'portion'}];
 m.items[0].cache.payload.nutrients.push([1057,'Caffeine','MG',5]);const before=digest(m),plan=planRecompute([m]);
 assert.equal(plan.meals.length,0);assert.equal(plan.excluded.missing_known_nutrient,1);assert.equal(digest(m),before);
});

for(const status of['finished','failed'])test(`ready ${status} pointer is eligible without clearing it`,()=>{
 const m=meal();m.post.active_job_id='prior';m.activeJob={id:'prior',post_id:m.post.id,status};const before=digest(m),plan=planRecompute([m]);assert.equal(plan.meals.length,1);assert.equal(plan.meals[0].before.post.active_job_id,'prior');assert.equal(digest(m),before);
});
for(const job of[null,{id:'prior',post_id:'foreign',status:'finished'},{id:'prior',post_id:'p',status:'queued'},{id:'prior',post_id:'p',status:'running'}])test(`uncertain or active pointer remains protected: ${job?.status??'missing'}/${job?.post_id??'missing'}`,()=>{
 const m=meal();m.post.active_job_id='prior';m.activeJob=job;const plan=planRecompute([m]);assert.equal(plan.meals.length,0);assert.equal(plan.excluded.protected_active_job,1);
});
