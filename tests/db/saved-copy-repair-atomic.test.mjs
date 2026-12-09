import {repairSavedCopy} from '../../src/lib/posts/saved-copy-repair.ts';
import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {spawn,spawnSync} from 'node:child_process';
const url=process.env.TEST_SQL_DATABASE_URL??process.env.SUPABASE_DB_URL;
function local(){assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'Disposable local database required');}
function sql(input){local();const r=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input,encoding:'utf8',timeout:10000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
function asyncSql(input){local();return new Promise((resolve,reject)=>{const child=spawn('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1']),out=[],errors=[];const timer=setTimeout(()=>child.kill('SIGKILL'),10000);child.stdout.on('data',x=>out.push(x));child.stderr.on('data',x=>errors.push(x));child.on('error',reject);child.on('close',code=>{clearTimeout(timer);code===0?resolve(Buffer.concat(out).toString()):reject(Error(Buffer.concat(errors).toString()));});child.stdin.end(input);});}
const literal=value=>"'"+JSON.stringify(value).replaceAll("'","''")+"'::jsonb";
function fixture(){return{owner:randomUUID(),post:randomUUID(),item:randomUUID(),operation:randomUUID(),other:randomUUID()};}
function seed(f){sql(`insert into auth.users(id)values('${f.owner}'),('${f.other}');insert into public.profiles(id,handle)values('${f.owner}','repair_'||'${f.owner}'),('${f.other}','repair_'||'${f.other}');insert into public.posts(id,user_id,caption,status,eaten_at,analysis_initialized_at)values('${f.post}','${f.owner}','Repair fixture','ready',now()-interval '1hour',now());insert into public.post_items(id,post_id,name,portion_text,portion_grams,source)values('${f.item}','${f.post}','Coffee, cup','240 ml',240,'user');insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients,source_ref)values('${f.item}',2,0,0,0,'[{"nutrientId":1051,"value":240},{"nutrientId":1057,"value":7},{"nutrientId":1089,"value":2},{"nutrientName":"Retained unknown","value":3},{"nutrientId":"1051","value":4}]','user:drink-tile');insert into public.copy_post_operations(operation_id,user_id,source_id,saved,eaten_at,post_id)select '${f.operation}','${f.owner}',gen_random_uuid(),true,eaten_at,id from public.posts where id='${f.post}';`);}
function clean(f){sql(`delete from public.posts where id='${f.post}';delete from public.copy_post_operations where operation_id='${f.operation}';delete from public.profiles where id in('${f.owner}','${f.other}');delete from auth.users where id in('${f.owner}','${f.other}');`);}
const intent=[{label:'Coffee, cup',ml:240,amount:7}];
function prepared(f){return[{post_item_id:f.item,name:'Coffee, cup',nutrition:{calories:2.4,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,source_ref:'user:drink-tile',micronutrients:[{nutrientId:1057,nutrientName:'Caffeine',unitName:'MG',value:95,basis:'portion'}]},intake:{kind:'caffeine',amount:95,ml:240,label:'Coffee, cup'}}];}
const snapshot=f=>JSON.parse(sql(`select public.saved_copy_repair_snapshot('${f.post}','${f.owner}');`));
const call=(f,before,rows=prepared(f),who=f.owner,source=intent)=>`select public.repair_saved_copy('${f.post}','${who}',${literal(before)},${literal(source)},${literal(rows)});`;
test('real concurrent repairs and an uncertain-ack replay settle one complete authoritative sheet state',async()=>{
 const f=fixture();seed(f);try{
  sql(`insert into public.intake_logs(user_id,post_id,source,kind,amount,ml,label)values('${f.owner}','${f.post}','sheet','caffeine',7,240,'Coffee, cup');`);
  const before=snapshot(f),query=call(f,before);const results=await Promise.all([asyncSql('begin;'+query+'select pg_sleep(0.2);commit;'),asyncSql(query)]);assert.equal(results.length,2);
  assert.equal(sql(call(f,before,null)),'t','Committed replay probe must avoid provider work');
  sql(query); // response loss: original before state is intentionally old
  const rows=JSON.parse(sql(`select jsonb_agg(jsonb_build_object('kind',kind,'amount',amount,'ml',ml,'source',source)) from public.intake_logs where post_id='${f.post}';`));
  assert.deepEqual(rows,[{kind:'caffeine',amount:95,ml:240,source:'sheet'}]);
  const state=snapshot(f);assert.equal(state.items[0].portion_grams,null);assert.equal(state.items[0].portion_text,'240 ml');assert.equal(state.items[0].nutrition.calories,2.4);
  assert.equal(sql(`select count(*) from public.saved_copy_repair_receipts where post_id='${f.post}';`),'1');
  assert.equal(sql(`select repaired_state=public.saved_copy_repair_snapshot('${f.post}','${f.owner}') from public.saved_copy_repair_receipts where post_id='${f.post}';`),'t','Receipt must see this transaction’s completed writes');
 }finally{clean(f);}
});
test('same-ID portion edits, cancellation and owner mismatch refuse stale repair without partial writes',()=>{
 const f=fixture();seed(f);try{
  const before=snapshot(f);sql(`update public.post_items set portion_grams=99 where id='${f.item}';`);
  sql(`begin;do $t$begin begin ${call(f,before).replace(/^select /,'perform ')} raise exception 'stale portion accepted';exception when sqlstate 'PT409' then null;end;end $t$;rollback;`);
  assert.equal(snapshot(f).items[0].portion_grams,99);assert.equal(sql(`select count(*) from public.saved_copy_repair_receipts where post_id='${f.post}';`),'0');
  sql(`begin;do $t$begin begin ${call(f,snapshot(f),prepared(f),f.other).replace(/^select /,'perform ')} raise exception 'foreign owner accepted';exception when insufficient_privilege then null;end;end $t$;rollback;`);
  sql(`update public.posts set deleted_at=now() where id='${f.post}';update public.copy_post_operations set cancelled=true where operation_id='${f.operation}';`);
  sql(`begin;do $t$begin begin ${call(f,before).replace(/^select /,'perform ')} raise exception 'cancelled copy repaired';exception when sqlstate 'PT410' then null;end;end $t$;rollback;`);
 }finally{clean(f);}
});
test('unknown intake strips water/caffeine without inventing intake; later same-ID edits cannot be replayed over',()=>{
 const f=fixture();seed(f);try{
  const before=snapshot(f),rows=[{post_item_id:f.item,name:'Coffee, cup',nutrition:null,intake:null}],unknown=[{label:'Mystery brew',ml:240}];
  sql(call(f,before,rows,f.owner,unknown));const after=snapshot(f),n=after.items[0].nutrition;
  assert.equal(after.items[0].portion_text,null);assert.equal(after.items[0].portion_grams,null);assert.equal(n.calories,2);assert.deepEqual(n.micronutrients,[{nutrientId:1089,value:2},{nutrientName:'Retained unknown',value:3},{nutrientId:'1051',value:4}]);
  assert.equal(sql(`select count(*) from public.intake_logs where post_id='${f.post}';`),'0');
  sql(`update public.post_items set portion_grams=50 where id='${f.item}';`);
  sql(`begin;do $t$begin begin ${call(f,after,rows,f.owner,unknown).replace(/^select /,'perform ')} raise exception 'later edit overwritten';exception when sqlstate 'PT409' then null;end;end $t$;rollback;`);
  assert.equal(snapshot(f).items[0].portion_grams,50);
 }finally{clean(f);}
});
test('repair RPCs and retry receipts are service-only',()=>{
 assert.equal(sql(`select has_function_privilege('anon','public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb)','execute') or has_function_privilege('authenticated','public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb)','execute') or has_function_privilege('authenticated','public.saved_copy_repair_snapshot(uuid,uuid)','execute') or has_table_privilege('authenticated','public.saved_copy_repair_receipts','select');`),'f');
 assert.equal(sql(`select has_function_privilege('service_role','public.repair_saved_copy(uuid,uuid,jsonb,jsonb,jsonb)','execute');`),'t');
});

test('invalid zero-caffeine and forced late-write failures leave portions, nutrition and sheet authority unchanged',()=>{
 const f=fixture();seed(f);try{
  sql(`insert into public.intake_logs(user_id,post_id,source,kind,amount,ml,label)values('${f.owner}','${f.post}','sheet','caffeine',7,240,'Coffee, cup');`);
  const before=snapshot(f),zero=prepared(f);zero[0].intake.amount=0;
  sql(`begin;do $t$begin begin ${call(f,before,zero).replace(/^select /,'perform ')} raise exception 'zero caffeine accepted';exception when invalid_parameter_value then null;end;end $t$;rollback;`);
  assert.deepEqual(snapshot(f),before);
  sql(`begin;create function pg_temp.reject_repair_sheet()returns trigger language plpgsql as $b$begin if new.post_id='${f.post}'::uuid then raise exception 'scripted sheet failure' using errcode='22023';end if;return new;end $b$;create trigger fixture_repair_sheet before insert on public.intake_logs for each row execute function pg_temp.reject_repair_sheet();do $t$begin begin ${call(f,before).replace(/^select /,'perform ')} raise exception 'late write accepted';exception when invalid_parameter_value then if sqlerrm<>'scripted sheet failure' then raise;end if;end;end $t$;rollback;`);
  assert.deepEqual(snapshot(f),before);assert.equal(sql(`select amount from public.intake_logs where post_id='${f.post}' and source='sheet';`),'7');
  assert.equal(sql(`select count(*) from public.saved_copy_repair_receipts where post_id='${f.post}';`),'0');
 }finally{clean(f);}
});

test('actual helper roundtrip preserves native high-precision SQL state via the opaque version',async()=>{
 const f=fixture();seed(f);try{
  sql(`update public.item_nutrition set calories=0.1234567890123456789 where post_item_id='${f.item}';`);
  const rounded=snapshot(f);assert.equal(rounded.items[0].nutrition.calories,0.12345678901234568);
  assert.equal(typeof rounded.version,'string');
  const admin={async rpc(name,args){
   if(name==='saved_copy_repair_snapshot')return{data:snapshot(f),error:null};
   assert.equal(name,'repair_saved_copy');const query=call(f,args.p_before,args.p_rows,f.owner,args.p_intent);return{data:JSON.parse(sql('select to_jsonb('+query.slice(7,-1)+');')),error:null};
  }};
  await repairSavedCopy(admin,f.post,f.owner,[]);
  assert.equal(sql(`select calories::text from public.item_nutrition where post_item_id='${f.item}';`),'0.1234567890123456789');
  assert.equal(sql(`select repaired_state=public.saved_copy_repair_snapshot('${f.post}','${f.owner}') from public.saved_copy_repair_receipts where post_id='${f.post}';`),'t');
 }finally{clean(f);}
});
