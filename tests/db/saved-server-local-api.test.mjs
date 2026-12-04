import * as collectionCursor from '../../src/lib/posts/collection-cursor.ts';
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import ts from 'typescript';import {spawnSync} from 'node:child_process';import {createClient} from '@supabase/supabase-js';
import {getCurrentItems} from '../../src/lib/nutrition/totals.ts';import {syncItemDrinks,drinksFromItems} from '../../src/lib/intake/drinks-from-items.ts';import {clearSavedCopySheetIntake,repairSavedCopy} from '../../src/lib/posts/saved-copy-repair.ts';import {CopyOperationError,copyOperation} from '../../src/lib/posts/copy-operation.ts';import {CaptureFailureError} from '../../src/lib/posts/capture-failure.ts';import {validEatenAt} from '../../src/lib/posts/eaten-at.ts';import {enqueueRetry} from '../../src/lib/posts/retry.ts';
const owner='14040000-0000-4000-8000-000000000001',other='14040000-0000-4000-8000-000000000002',post='14040000-0000-4000-8000-000000000003',item='14040000-0000-4000-8000-000000000004';
const url=process.env.NEXT_PUBLIC_SUPABASE_URL;assert.equal(new URL(url).hostname,'127.0.0.1');assert.match(process.env.SUPABASE_DB_URL,/\/saved1404_[a-z0-9_]+\?/);
const sql=input=>{const r=spawnSync('/usr/bin/psql',[process.env.SUPABASE_DB_URL,'-XqAt','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:15000});assert.equal(r.status,0,r.stderr);return r.stdout.trim()};
const admin=createClient(url,process.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}}),session=createClient(url,process.env.TEST_OWNER_JWT,{auth:{persistSession:false}}),stranger=createClient(url,process.env.TEST_OTHER_JWT,{auth:{persistSession:false}});
const checked=r=>{assert.equal(r.error,null,JSON.stringify(r.error));return r.data};
const windows=[];const mocks={'./collection-cursor':collectionCursor,'@/lib/posts/feed-photo-url':{smallFeedPhotoUrl:()=>''},'@/lib/posts/capture-failure':{CaptureFailureError},'./copy-operation':{CopyOperationError,copyOperation:async(...args)=>{const id=await copyOperation(...args);if(args[3])windows.push(checked(await session.from('intake_logs').select('source,amount').eq('post_id',id)));return id}},'@/lib/intake/drinks-from-items':{syncItemDrinks,drinksFromItems},'@/lib/nutrition/totals':{getCurrentItems},'@/lib/posts/retry':{enqueueRetry},'./saved-copy-repair':{clearSavedCopySheetIntake,repairSavedCopy:async(...args)=>{try{return await repairSavedCopy(...args)}catch(error){console.error('LOCAL_REPAIR_DIAGNOSTIC',error.message,error.cause?.code);throw error}}},'@/lib/pipeline/capture-zone':{saveCaptureZone:async()=>{},CaptureZoneConflictError:class extends Error{}},'@/lib/pipeline/results-card':{renderResultsCard:async()=>{}},'./eaten-at':{validEatenAt}};
const exports={},source=fs.readFileSync(new URL('../../src/lib/posts/saved.ts',import.meta.url),'utf8');vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,console,require:n=>{assert.ok(n in mocks,n);return mocks[n]}});
test('actual local API: server save/copy under owner policies and revoked policies; legacy snapshot and counterexample',async()=>{
 sql(`insert into auth.users(id,email)values('${owner}','saved1404-owner.invalid'),('${other}','saved1404-other.invalid');insert into public.profiles(id,handle)values('${owner}','saved1404_owner'),('${other}','saved1404_other');insert into public.posts(id,user_id,caption,eaten_at,status,analysis_initialized_at)values('${post}','${owner}','Saved tea proof',now()-interval '1hour','ready',now());insert into public.post_items(id,post_id,name,portion_grams,portion_text,source)values('${item}','${post}','Black tea',300,'300 ml','user');insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,fibre_g,sugar_g,sodium_mg,micronutrients,source_ref,food_category)values('${item}',0,0,0,0,0,0,0,'[{"nutrientId":1057,"nutrientName":"Caffeine","value":60,"unitName":"MG","basis":"portion"}]','14355','Beverages');`);
 const tupleNutrients=[[1008,'Energy','KCAL',1],[1003,'Protein','G',0],[1005,'Carbohydrate','G',0],[1004,'Fat','G',0],[1079,'Fibre','G',0],[2000,'Sugar','G',0],[1093,'Sodium','MG',0],[1057,'Caffeine','MG',20]];
 const stack=process.env.MFA_STACK_CHECK==='1';const payload={fdcId:173227,description:'Beverages, tea, black, brewed, prepared with tap water',dataType:'SR Legacy',foodCategory:'tea',...(stack?{nutrients:tupleNutrients}:{foodNutrients:tupleNutrients.map(([id,name,unitName,amount])=>({nutrient:{id,name,unitName},amount}))})};
 const key=stack?'fdc-detail-v2:173227':'fdc-detail:173227';const entry={kind:stack?'fdc-detail-v2':'fdc-detail-v1',fdcId:173227,payload};
 checked(await admin.from('fdc_cache').upsert({query:key,response:entry},{onConflict:'query'}));

 const functionHashes=sql("select jsonb_object_agg(oid::regprocedure::text,md5(pg_get_functiondef(oid))) from pg_proc where pronamespace='public'::regnamespace and proname in('save_meal_from_post','copy_owned_saved_meal','log_saved_meal','publish_copy_operation')");
 const columns=sql("select string_agg(column_name,',') from information_schema.columns where table_schema='public' and table_name='item_nutrition'").split(',');
 const metadata=['record_description','record_data_type','resolution'];
 if(process.env.MFA_STACK_CHECK==='1')for(const name of metadata)assert.ok(columns.includes(name),'Stack DB must contain '+name);
 const present=metadata.filter(name=>columns.includes(name));
 if(present.length){const assignments=present.map(name=>name==='resolution'?`resolution='{"source":"selected","name":"Black tea","reference":"14355","matcherVersion":"saved1404-fixture"}'::jsonb`:`${name}='${name==='record_description'?'Held full record':'SR Legacy'}'`);sql(`update public.item_nutrition set ${assignments.join(',')} where post_item_id='${item}'`);}
 const saved=await exports.savePost(admin,post,owner);assert.ok(saved.id);let snapshot=checked(await session.from('saved_meals').select('*').eq('id',saved.id).single());assert.equal(snapshot.items[0].nutrition.micronutrients[0].value,60);for(const name of present)assert.ok(snapshot.items[0].nutrition[name]!=null,'Saved full row retains '+name);assert.ok(snapshot.drinks.every(row=>row.source==='item'));
 const normalCopy=await exports.logMeal(session,admin,saved.id,new Date().toISOString(),true,'UTC',crypto.randomUUID(),owner);
 const copiedItem=checked(await session.from('current_post_items').select('id').eq('post_id',normalCopy.postId).single());
 const copiedNutrition=checked(await admin.from('item_nutrition').select('*').eq('post_item_id',copiedItem.id).single());
 for(const name of present)assert.deepEqual(copiedNutrition[name],name==='resolution'?{...snapshot.items[0].nutrition[name],source:'copied'}:snapshot.items[0].nutrition[name],'Full row survives save→copy: '+name);
 const forged=[{source:'sheet',kind:'caffeine',label:'Black tea, mug',amount:7,ml:300}];checked(await session.from('saved_meals').update({drinks:forged}).eq('id',saved.id));
 async function checkSizeCases(writer){
 for(const [label,ml,known] of [['Water, glass',500,true],['Water, glass',501,false],['Mystery brew, cup',240,false]]){
  const waterItems=[{name:label,portion_text:'250 g',portion_grams:250,nutrition:{calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,source_ref:'user:drink-tile',micronutrients:[{nutrientId:1051,nutrientName:'Water',unitName:'G',basis:'portion',value:250}]}}];
  checked(await writer.from('saved_meals').update({items:waterItems,drinks:[{source:'sheet',kind:'caffeine',label,amount:7,ml}]}).eq('id',saved.id));
  const result=await exports.logMeal(session,admin,saved.id,new Date().toISOString(),true,'UTC',crypto.randomUUID(),owner);
  const rows=checked(await session.from('intake_logs').select('kind,amount,ml,source').eq('post_id',result.postId));
  const own=checked(await session.from('current_post_items').select('id,portion_text,portion_grams').eq('post_id',result.postId).single());
  const n=checked(await admin.from('item_nutrition').select('*').eq('post_item_id',own.id).single());
  if(known){assert.deepEqual(rows,[{kind:'water',amount:500,ml:500,source:'sheet'}]);assert.equal(own.portion_text,'500 ml');}
  else{assert.deepEqual(rows,[]);assert.equal(own.portion_text,null);assert.equal(own.portion_grams,null);assert.equal(n.calories,0);assert.ok(!n.micronutrients.some(row=>row.nutrientId===1051||row.nutrientId===1057));}
 }
 }
 await checkSizeCases(session);
 // Restore the crafted tea counterexample after the independent size/unknown cases.
 checked(await session.from('saved_meals').update({items:snapshot.items,drinks:forged}).eq('id',saved.id));
 const copied=await exports.logMeal(session,admin,saved.id,new Date().toISOString(),true,'UTC',crypto.randomUUID(),owner);let intake=checked(await session.from('intake_logs').select('source,amount,ml').eq('post_id',copied.postId));assert.deepEqual(intake,[{source:'sheet',amount:60,ml:300}]);assert.ok(windows.some(rows=>rows.some(row=>row.source==='sheet'&&row.amount===7)),'The pre-repair committed window is observable, not hidden by this app-only repair');
 // Preserve a pre-migration existing snapshot, including a deleted original.
 await exports.savePost(admin,post,owner);
 sql(fs.readFileSync(new URL('../../supabase/migrations/0093_saved_meals_server_writes.sql',import.meta.url),'utf8'));
 const denied=await session.from('saved_meals').insert({user_id:owner,name:'Forged sheet',items:snapshot.items,drinks:forged});assert.equal(denied.error?.code,'42501');
 const update=await session.from('saved_meals').update({drinks:forged}).eq('id',saved.id).select('id');assert.equal(update.error,null);assert.deepEqual(update.data,[]);
 snapshot=checked(await session.from('saved_meals').select('*').eq('id',saved.id).single());assert.ok(snapshot.drinks.every(row=>row.source==='item'));
 assert.deepEqual(checked(await stranger.from('saved_meals').select('id').eq('id',saved.id)),[]);
 await checkSizeCases(admin); // existing legacy blobs seeded through service, not a now-denied owner write
 checked(await admin.from('saved_meals').update({items:snapshot.items,drinks:forged}).eq('id',saved.id));
 const protectedLegacy=await exports.logMeal(session,admin,saved.id,new Date().toISOString(),true,'UTC',crypto.randomUUID(),owner);
 assert.deepEqual(checked(await session.from('intake_logs').select('source,amount,ml').eq('post_id',protectedLegacy.postId)),[{source:'sheet',amount:60,ml:300}]);
 await exports.savePost(admin,post,owner); // service UPDATE works despite revoked owner UPDATE
 checked(await session.from('saved_meals').delete().eq('id',saved.id));const after=await exports.savePost(admin,post,owner); // service INSERT works too
 const copiedAfter=await exports.logMeal(session,admin,after.id,new Date().toISOString(),true,'UTC',crypto.randomUUID(),owner);intake=checked(await session.from('intake_logs').select('source,amount,ml').eq('post_id',copiedAfter.postId));assert.deepEqual(intake,[{source:'item',amount:60,ml:300}]);
 checked(await admin.from('posts').delete().eq('id',post));const detached=checked(await session.from('saved_meals').select('source_post_id').eq('id',after.id).single());assert.equal(detached.source_post_id,null);
 const oldCopy=await exports.logMeal(session,admin,after.id,new Date().toISOString(),true,'UTC',crypto.randomUUID(),owner);assert.deepEqual(checked(await session.from('intake_logs').select('source,amount,ml').eq('post_id',oldCopy.postId)),[{source:'item',amount:60,ml:300}]);
 assert.equal(sql("select jsonb_object_agg(oid::regprocedure::text,md5(pg_get_functiondef(oid))) from pg_proc where pronamespace='public'::regnamespace and proname in('save_meal_from_post','copy_owned_saved_meal','log_saved_meal','publish_copy_operation')"),functionHashes);
 sql(fs.readFileSync(new URL('../../supabase/rollback/0093_saved_meals_server_writes.sql',import.meta.url),'utf8'));checked(await session.from('saved_meals').update({drinks:forged}).eq('id',after.id));assert.equal(checked(await session.from('saved_meals').select('drinks').eq('id',after.id).single()).drinks[0].amount,7);
 console.log(JSON.stringify({unappliedSaveCopy:true,appliedSaveCopy:true,rawInsertDenied:true,rawUpdateZeroRows:true,oldSnapshotSourceDeletedWorks:true,functionsUnchanged:true,rollbackRestored:true,preRepairWindowObserved:true,provenance:'server-validated sheet or item',allowedWater:true,disallowedWaterUnknown:true,unmappedUnknown:true,metadataColumns:present,providers:0}));
});
