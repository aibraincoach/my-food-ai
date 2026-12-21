import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {groupMeals,joinMealGroup,removeMealFromGroup,splitMealGroup} from '../src/lib/meal-groups/index.ts';
import {PRIOR} from '../src/lib/pipeline/prior.ts';
const sql=fs.readFileSync(new URL('../supabase/migrations/0181_meal_groups.sql',import.meta.url),'utf8');
test('the SQL same-place distance matches the app PRIOR.placeMetres',()=>{
 const m=sql.match(/meal_group_distance_metres\(\) returns double precision[\s\S]*?select\s+(\d+(?:\.\d+)?)::double precision/);
 assert.ok(m,'distance function exists');assert.equal(Number(m[1]),PRIOR.placeMetres);
});
function db(result){const calls=[];return{calls,rpc:async(name,args)=>{calls.push({name,args});return result;}};}
test('groupMeals calls group_meals and returns the group id; repeats and refusals map cleanly',async()=>{
 const ok=db({data:{ok:true,group_id:'g1',joined:3},error:null});
 assert.deepEqual(await groupMeals(ok,'u1',['p1','p2','p3'],'Asia/Tokyo'),{ok:true,groupId:'g1',joined:3});
 assert.deepEqual(ok.calls,[{name:'group_meals',args:{p_post_ids:['p1','p2','p3'],p_time_zone:'Asia/Tokyo'}}]);
 assert.deepEqual(await groupMeals(db({}),'u1',['p1']),{ok:false,reason:'invalid'});
 assert.deepEqual(await groupMeals(db({data:null,error:{code:'PT409'}}),'u1',['p1','p2']),{ok:false,reason:'conflict'});
 assert.deepEqual(await groupMeals(db({data:null,error:{code:'22023'}}),'u1',['p1','p2']),{ok:false,reason:'invalid'});
 assert.deepEqual(await groupMeals(db({data:null,error:{code:'42501'}}),'u1',['p1','p2']),{ok:false,reason:'not_found'});
 assert.deepEqual(await groupMeals(db({data:null,error:{code:'XX000'}}),'u1',['p1','p2']),{ok:false,reason:'unavailable'});
});
test('join, remove and split call their RPCs and return structured results',async()=>{
 const join=db({data:{ok:true,group_id:'g1',joined:1},error:null});
 assert.deepEqual(await joinMealGroup(join,'u1','g1','p4','UTC'),{ok:true,groupId:'g1',joined:1});
 assert.equal(join.calls[0].name,'join_meal_group');
 const remove=db({data:{ok:true,group_id:null,removed:1},error:null});
 assert.deepEqual(await removeMealFromGroup(remove,'u1','p2'),{ok:true,groupId:null,removed:1});
 const split=db({data:{ok:true,split:true},error:null});
 assert.deepEqual(await splitMealGroup(split,'u1','g1'),{ok:true,groupId:null,split:true});
 assert.deepEqual(await splitMealGroup(db({data:{ok:true,split:false},error:null}),'u1','g1'),{ok:true,groupId:null,split:false});
});
