// Current source versus candidate, actual SQL RPCs on a disposable migrated DB.
// Every baseline replacement, seed and write is rolled back by its own connection.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {spawnSync} from 'node:child_process';
const cases=JSON.parse(fs.readFileSync(new URL('../fixtures/shared-writer/parity.json',import.meta.url),'utf8'));
const publication=fs.readFileSync(new URL('../fixtures/shared-writer/saved-publication.sql',import.meta.url),'utf8');
const owner='15370000-0000-4000-8000-000000000001';
const q=v=>v===null?'null':"'"+String(v).replaceAll("'","''")+"'";
const json=v=>q(JSON.stringify(v))+'::jsonb';
function sql(input){const url=process.env.TEST_SQL_DATABASE_URL??process.env.SUPABASE_DB_URL;assert.equal(process.env.MFA_TEST_DISPOSABLE,'1');assert.ok(url&&['127.0.0.1','localhost','[::1]'].includes(new URL(url).hostname),'Disposable local database required');const r=spawnSync('psql',['-XqAt','--dbname',url,'-v','ON_ERROR_STOP=1'],{input:'begin;set local lock_timeout=\'1s\';set local statement_timeout=\'5s\';'+input+'rollback;',encoding:'utf8',timeout:12000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr);return r.stdout.trim().split('\n').filter(Boolean);}
function insert(table,row){return `insert into public.${table}(${Object.keys(row).join(',')})select ${Object.keys(row).map(k=>'r.'+k).join(',')} from jsonb_populate_record(null::public.${table},${json(row)})r;`;}
function replace(value){return JSON.parse(JSON.stringify(value).replaceAll('$LOCAL_AUTH_OWNER',owner).replaceAll('$OWNED_LOCAL_SYNTHETIC_PHOTO',owner+'/fixture.jpg'));}
function seed(c){const s=replace(c.seed),post={...s.post,active_job_id:null,analysis_initialized_at:'2026-01-01T00:00:00Z',render_time_zone:'UTC'},item={...s.item};delete item.nutrition;if(c.signature.includes('correct_barcode'))item.gtin=c.arguments.p_gtin;let out=`insert into auth.users(id)values('${owner}');insert into public.profiles(id,handle)values('${owner}','writer-parity');`+insert('posts',post)+insert('post_items',item)+insert('item_nutrition',{post_item_id:item.id,...s.item.nutrition});
 if(s.job){out+=insert('jobs',s.job)+`update public.posts set active_job_id='${s.job.id}'where id='${post.id}';`;}
 if(s.photo)out+=insert('post_media',s.photo);
 if(s.comment)out+=insert('post_comments',s.comment);
 if(s.saved)out+=insert('saved_meals',s.saved);
 out+=`select set_config('request.jwt.claims','{"sub":"${owner}","role":"authenticated"}',true);`;
 return out;
}
function call(c,candidate){const args=replace(c.arguments);if(candidate&&c.signature.startsWith('public.copy_owned_saved_meal'))return `select pg_temp.publish_saved_fixture(${q(args.p_id)}::uuid,${q(args.p_eaten_at)}::timestamptz);`;
 const types=c.signature.slice(c.signature.indexOf('(')+1,-1).split(',');return 'select '+c.signature.split('(')[0]+'('+Object.values(args).map((v,i)=>v===null?'null::'+types[i]:types[i]==='jsonb'?json(v):types[i]==='uuid[]'?'array['+v.map(q).join(',')+']::uuid[]':q(v)+'::'+types[i]).join(',')+');';}
// Order by the entire normalized value: original/copy rows may tie on name/ref/calories.
// JSONB ordering preserves duplicates and exact native numeric/NULL/record content.
const snapshot=`select 'ROWS:'||coalesce(jsonb_agg(normalized order by normalized),'[]'::jsonb)::text from(select jsonb_build_object('item',jsonb_build_object('name',i.name,'portion_text',i.portion_text,'portion_grams_text',i.portion_grams::text),'nutrition',to_jsonb(n)-'post_item_id','numeric_text',jsonb_build_array(n.calories::text,n.protein_g::text,n.carbs_g::text,n.fat_g::text,n.fibre_g::text,n.sugar_g::text,n.sodium_mg::text),'sql_nulls',jsonb_build_array(n.micronutrients is null,n.resolution is null)) as normalized from public.current_post_items i join public.item_nutrition n on n.post_item_id=i.id join public.posts p on p.id=i.post_id where p.user_id='${owner}')as parity_rows;`;
for(const c of cases)test('current16 actual RPC row/NULL/record parity: '+c.signature,()=>{
 if(!c.signature.startsWith('public.copy_owned_saved_meal'))assert.ok(sql(`select 'BODY:'||md5(prosrc)from pg_proc where oid=to_regprocedure(${q(c.signature)});`).includes('BODY:'+c.candidateBodyMd5),'Installed candidate must match exact generated body');
 const baseline=sql(c.originalDefinition+seed(c)+call(c,false)+snapshot).find(x=>x.startsWith('ROWS:'));
 const result=sql(publication+seed(c)+call(c,true)+snapshot).find(x=>x.startsWith('ROWS:'));
 assert.ok(baseline&&result,'Both real calls must return nutrition rows');assert.notEqual(baseline,'ROWS:[]','Baseline must contain nutrition');assert.notEqual(result,'ROWS:[]','Candidate must contain nutrition');assert.equal(result,baseline);
 if(c.signature==='public.copy_owned_post(uuid,timestamptz)'){const rows=JSON.parse(result.slice(5));assert.equal(rows.length,2,'Both original and copied nutrition rows must remain in parity');assert.deepEqual(rows.map(row=>row.nutrition.resolution.source).sort(),['copied','selected']);}
});
test('shared helper is private; current live caller ownership/security/config/ACL match source-preserving replacement',()=>{
 const helper='public.store_item_nutrition(uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,jsonb,text,text,text,text,jsonb,boolean)';
 const out=sql(`select 'ACL:'||has_function_privilege('anon',${q(helper)},'execute')||','||has_function_privilege('authenticated',${q(helper)},'execute')||','||has_function_privilege('service_role',${q(helper)},'execute');select 'OLD:'||(to_regprocedure('public.copy_owned_saved_meal(uuid,timestamptz)')is null);`);assert.ok(out.includes('ACL:false,false,false'));assert.ok(out.includes('OLD:true'));
 for(const c of cases.filter(c=>!c.signature.startsWith('public.copy_owned_saved_meal'))){
  const descriptor=`select jsonb_build_object('owner',proowner,'acl',coalesce(proacl,acldefault('f',proowner)),'definer',prosecdef,'config',proconfig,'language',prolang,'volatility',provolatile,'strict',proisstrict)::text from pg_proc where oid=to_regprocedure(${q(c.signature)});`;
  const actual=sql(descriptor).at(-1),original=sql(c.originalDefinition+descriptor).at(-1);assert.equal(actual,original,c.signature);
 }
});

test('actual helper preserves precision, SQL NULL, fresh duplicate refusal and existing JSON-wrapper replacement',()=>{
 const c=cases.find(c=>c.signature==='public.write_item_nutrition(uuid,jsonb)'),id=c.uuidMap.item;
 const out=sql(seed(c)+`do $test$ declare before_row jsonb;begin
 select to_jsonb(n)into before_row from public.item_nutrition n where post_item_id='${id}';
 begin
 perform public.store_item_nutrition('${id}',1,2,3,4,5,6,7,'[]',null,null,null,null,null,false);
 raise exception 'Fresh duplicate was accepted';exception when unique_violation then null;end;
 if(select to_jsonb(n)from public.item_nutrition n where post_item_id='${id}')is distinct from before_row then raise exception 'Fresh failure changed row';end if;
 perform public.write_item_nutrition('${id}','{"calories":0.1234567890123456789,"micronutrients":null,"resolution":null}');
 if not exists(select 1 from public.item_nutrition where post_item_id='${id}'and calories::text='0.1234567890123456789'and protein_g is null and micronutrients='[]'::jsonb and resolution is null and record_description is null and record_data_type is null)then raise exception 'UPSERT precision, NULL or metadata changed';end if;
 end $test$;select 'CONFLICT:ok';`);assert.ok(out.includes('CONFLICT:ok'));
});
