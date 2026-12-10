import test from 'node:test';
import assert from 'node:assert/strict';
import {retainedLeftoversTarget,retainedLeftoversRows} from '../src/lib/pipeline/retained-leftovers.ts';
const forbidden={from(){assert.fail('No provider or database lookup is needed for retained positive density');}};
const item={id:'now',name:'Toast',source:'model',portion_grams:30,not_eaten_grams:70,not_eaten_calories:140,calories:60,protein_g:3,carbs_g:6,fat_g:1.5,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],source_ref:'123',portion_text:'30 g',box:null,mask_path:null};
const snapshot=(id,photo,grams)=>({id,payload:{remainder_photo_id:photo,remainder_applied:true,leftover_items:[{old_id:'original',name:'Toast',leftovers_snapshot:true,not_eaten_grams:grams,nutrition:{source_ref:'123'}}]}});
const ancestry=new Map([['now',new Set(['now','original'])]]);
test('a rejected new photo cannot replace a previously accepted snapshot',()=>{
 const good=snapshot('job-good','good',70),failed={id:'job-bad',payload:{remainder_photo_id:'bad',remainder_applied:false}};
 const before=retainedLeftoversTarget([{id:'good'}],[failed,good]);
 assert.deepEqual(retainedLeftoversTarget([{id:'good'},{id:'bad'}],[failed,good]),before);
 assert.deepEqual(retainedLeftoversTarget([{id:'good'}],[failed,good]),before,'removing never-applied bad photo changes no accepted state');
});
test('removing latest accepted photo restores prior accepted absolute quantity once without model I/O',async()=>{
 const target=retainedLeftoversTarget([{id:'first'}],[snapshot('later','removed',70),snapshot('earlier','first',40)]);
 const rows=await retainedLeftoversRows(forbidden,'post',[item],target,ancestry);
 assert.equal(rows[0].portion_grams,60);assert.equal(rows[0].not_eaten_grams,40);assert.equal(rows[0].nutrition.calories,120);assert.equal(rows[0].nutrition.protein_g,6);assert.equal(rows[0].not_eaten_calories,80);assert.equal(rows[0].nutrition.fibre_g,null);
});
test('removing the only accepted photo restores full served nutrition without model I/O',async()=>{
 const rows=await retainedLeftoversRows(forbidden,'post',[item],null,ancestry);
 assert.equal(rows[0].portion_grams,100);assert.equal(rows[0].not_eaten_grams,0);assert.equal(rows[0].nutrition.calories,200);assert.equal(rows[0].nutrition.protein_g,10);
});
test('unrecognized legacy receipt and changed food identity refuse instead of guessing',async()=>{
 const legacy=snapshot('job','photo',40);delete legacy.payload.leftover_items[0].leftovers_snapshot;
 assert.throws(()=>retainedLeftoversTarget([{id:'photo'}],[legacy]),/unavailable/);
 const target=retainedLeftoversTarget([{id:'photo'}],[snapshot('job','photo',40)]);
 await assert.rejects(retainedLeftoversRows(forbidden,'post',[{...item,name:'New food'}],target,ancestry),/changed/);
});

test('delete request for never-applied photo submits no numeric rows and retains opaque state fence',async()=>{
 const {removeLeftoversPhoto}=await import('../src/lib/posts/remove-leftovers-photo.ts');
 const calls=[];const legacy={id:'accepted',payload:{remainder_photo_id:'good',remainder_applied:true,leftover_items:[{old_id:'old',not_eaten_grams:40}]}};
 const state={version:'opaque-native-version',items:[],lineage:[],photos:[{id:'good',not_eaten:true},{id:'bad',not_eaten:true}],receipts:[legacy]};
 const db={async rpc(name,args){calls.push({name,args});if(name==='leftovers_removal_snapshot')return {data:state,error:null};if(name==='remove_leftovers_snapshot')return {data:true,error:null};assert.fail('No async rebuild or provider call');},from(){assert.fail('Never-applied removal must not read or modify nutrition');}};
 assert.equal(await removeLeftoversPhoto(db,'post','owner','bad'),true);
 assert.equal(calls.length,2);assert.equal(calls[1].args.p_version,'opaque-native-version');assert.equal(calls[1].args.p_target_job_id,'accepted');assert.equal(calls[1].args.p_items,null);assert.equal(calls[1].args.p_message,null);
});
test('delete request prepares absolute retained rows and existing removal summary without model I/O',async()=>{
 const {removeLeftoversPhoto}=await import('../src/lib/posts/remove-leftovers-photo.ts');
 const state={version:'native-state',items:[{...item,nutrition:{...item,post_item_id:item.id}}],lineage:[{id:'now',supersedes:'original'},{id:'original',supersedes:null}],photos:[{id:'good',not_eaten:true},{id:'latest',not_eaten:true}],receipts:[snapshot('last','latest',70),snapshot('first','good',40)]};
 let write;const db={async rpc(name,args){if(name==='leftovers_removal_snapshot')return {data:state,error:null};assert.equal(name,'remove_leftovers_snapshot');write=args;return {data:true,error:null};},from(){assert.fail('No model or density lookup for retained positive quantity');}};
 assert.equal(await removeLeftoversPhoto(db,'post','owner','latest'),true);
 assert.equal(write.p_target_job_id,'first');assert.equal(write.p_items[0].portion_grams,60);assert.equal(write.p_items[0].nutrition.calories,120);assert.equal(write.p_message.values.kind,'removal');assert.equal(write.p_message.values.removal.kind,'removedLeftovers');
});
