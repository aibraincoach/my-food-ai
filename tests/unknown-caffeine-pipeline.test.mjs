import test from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import{spawnSync}from'node:child_process';import{pipelineHarness}from'./fake-meta/harness.mjs';
const answer=value=>({status:'completed',output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}],usage:{input_tokens:1,output_tokens:1}});
test('historical no-caffeine coffee keeps240ml and copies unknown caffeine without the retired estimate producer',{skip:!process.env.SUPABASE_DB_URL?'requires the disposable local stack':false},async()=>{
 const u=new URL(process.env.SUPABASE_DB_URL);assert.ok(['127.0.0.1','localhost','[::1]'].includes(u.hostname));assert.ok(['127.0.0.1','localhost','[::1]'].includes(new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname));
 const sql=text=>{const r=spawnSync('psql',['-XqAt','-v','ON_ERROR_STOP=1'],{input:text,encoding:'utf8',timeout:10000,env:{PATH:process.env.PATH,PGHOST:u.hostname,PGPORT:u.port,PGDATABASE:u.pathname.slice(1),PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password),PGSSLMODE:'disable',PGOPTIONS:'-c statement_timeout=5000 -c lock_timeout=1000'}});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 const before=JSON.parse(sql("select json_build_object('constraint',(select pg_get_constraintdef(oid) from pg_constraint where conrelid='public.intake_logs'::regclass and conname='intake_amount_range'),'not_null',(select attnotnull from pg_attribute where attrelid='public.intake_logs'::regclass and attname='amount'));"));
 const migration=fs.readFileSync(new URL('../supabase/migrations/0088_unknown_item_caffeine.sql',import.meta.url),'utf8');
 let h,saved;const copies=[];const name='Kopi talua fixture1143';
 try{
  sql('begin;'+migration+'commit;');
  h=await pipelineHarness({searchFixtures:{[name]:{foods:[]}},modelResponses:{
   'spark-identify.json':answer({nutrition_label:false,needs_input:null,summary:'Coffee',items:[{name,portion_grams:240,portion_text:'240 ml',region_index:0,confidence:0.9}]})
  }});
  const meal=await h.post(true);
  // Historical unavailable fixture, not a new model estimate. Keep current
  // native reader/hydration/copy/0088 migration coverage after producer removal.
  assert.match(meal.id,/^[a-f0-9-]{36}$/);assert.match(meal.jobId,/^[a-f0-9-]{36}$/);
  sql(`begin;update public.posts set active_job_id=null,status='ready'where id='${meal.id}';delete from public.jobs where id='${meal.jobId}'and post_id='${meal.id}';insert into public.post_items(post_id,name,portion_grams,portion_text,source)values('${meal.id}','${name}',240,'240 ml','model');insert into public.item_nutrition(post_item_id,calories,protein_g,carbs_g,fat_g,micronutrients,source_ref,food_category)select id,null,null,null,null,'[]'::jsonb,'unavailable:no_caffeine:','coffee'from public.post_items where post_id='${meal.id}';insert into public.intake_logs(user_id,post_id,post_item_id,kind,amount,ml,label,source,logged_at)select p.user_id,p.id,i.id,'caffeine',null,240,'${name}','item',p.eaten_at from public.posts p join public.post_items i on i.post_id=p.id where p.id='${meal.id}';commit;`);
  assert.equal(h.fake.calls.filter(c=>c.schema==='nutrition_estimate').length,0);
  const post=await h.admin.from('posts').select('status').eq('id',meal.id).single();assert.equal(post.data.status,'ready');
  const item=await h.admin.from('current_post_items').select('id,name,portion_grams,portion_text,item_nutrition(*)').eq('post_id',meal.id).single();assert.equal(item.error,null);
  const n=Array.isArray(item.data.item_nutrition)?item.data.item_nutrition[0]:item.data.item_nutrition;assert.match(n.source_ref,/^unavailable:no_caffeine:/);assert.equal(n.food_category,'coffee');assert.equal(n.calories,null);
  const intake=await h.admin.from('intake_logs').select('kind,amount,ml').eq('post_id',meal.id);assert.deepEqual(intake.data,[{kind:'caffeine',amount:null,ml:240}]);
  const {getPostHydrationData}=await import('../src/lib/intake/hydration.ts');const owner=(await h.user.auth.getUser()).data.user.id;
  const hydrated=(await getPostHydrationData(h.admin,owner,[{id:meal.id,eaten_at:(await h.admin.from('posts').select('eaten_at').eq('id',meal.id).single()).data.eaten_at}],'UTC'))[meal.id];assert.equal(hydrated.kind,'drink');assert.equal(hydrated.dayHydration.drinksMl>=240,true);assert.equal(hydrated.drink.caffeineUnknown,true);
  const {unavailableSentence}=await import('../src/lib/fdc/unavailable.ts');const{nutritionTranslator}=await import('../src/i18n/nutrition.ts');assert.match(unavailableSentence(name,n.source_ref,nutritionTranslator('en'),'en'),/no usable caffeine figure.*not used/);
  const {savePost}=await import('../src/lib/posts/saved.ts');saved=(await savePost(h.admin,meal.id,owner)).id;
  const snapshot=await h.user.from('saved_meals').select('drinks').eq('id',saved).single();assert.equal(snapshot.data.drinks[0].amount,null);assert.equal(snapshot.data.drinks[0].ml,240);
  for(const [fn,args]of [['log_post_again',{p_post_id:meal.id,p_eaten_at:new Date().toISOString()}],['log_saved_meal',{p_id:saved,p_eaten_at:new Date().toISOString()}]]){
   const copy=await h.user.rpc(fn,args);assert.equal(copy.error,null);copies.push(copy.data);
   const {syncItemDrinks}=await import('../src/lib/intake/sync-item-drinks.ts');await syncItemDrinks(h.admin,copy.data);
   const rows=await h.admin.from('intake_logs').select('kind,amount,ml').eq('post_id',copy.data);assert.deepEqual(rows.data,[{kind:'caffeine',amount:null,ml:240}]);
  }
 }finally{
  if(h){try{if(saved)assert.equal((await h.admin.from('saved_meals').delete().eq('id',saved)).error,null);if(copies.length)assert.equal((await h.admin.from('posts').delete().in('id',copies)).error,null);}finally{await h.cleanup();}}
  sql('begin;alter table public.intake_logs drop constraint intake_amount_range;alter table public.intake_logs add constraint intake_amount_range '+before.constraint+';alter table public.intake_logs alter column amount '+(before.not_null?'set':'drop')+' not null;commit;');
 }
});
