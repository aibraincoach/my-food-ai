import {parseFoodDetail} from '../src/lib/fdc/client.ts';
import {encodeCacheFood} from '../src/lib/fdc/cache.ts';
import {DECLARED_PORTION_FORMAT,US_FL_OZ_ML} from '../src/lib/nutrition/units.ts';
import {fixtureCache} from './fixtures/fdc-cache-envelope.mjs';
// node --import tsx --env-file=.env.local --test tests/drink-post.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {randomUUID} from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { parseDrinkInput, postDrink } from "../src/lib/intake/post-drink.ts";
import { hydrationSoFar, getDrinkCardsData } from "../src/lib/intake/hydration.ts";
import { dateInZone } from "../src/lib/posts/days.ts";
import { signInAsTestUser } from "../scripts/lib/session.mjs";

const operation={id:'11111111-1111-4111-8111-111111111111',key:'a'.repeat(64),eatenAt:'2026-01-01T12:00:00Z'};
const migration = readFileSync(new URL("../supabase/migrations/0019_intake_logs_drink.sql", import.meta.url), "utf8");

test("drink data is bounded and caffeine/labels come from the server", () => {
  assert.deepEqual(parseDrinkInput({ tile: 4, caffeineMg: 999 }), { id:"cola", kind: "caffeine", label: "Coca-Cola, can", ml: 330, caffeineMg: 31 });
  assert.equal(parseDrinkInput({ tile: 4, ml: 1 }), null, "unsupported tile sizes cannot silently become a default");
  assert.equal(parseDrinkInput({ tile: 9 }), null);
  assert.equal(parseDrinkInput({ tile: -1 }), null);
  assert.equal(parseDrinkInput({ tile: "4" }), null);
  for (const body of [{kind:"water",ml:330},{kind:"caffeine",ml:240},null, { kind: "water", ml: 0 }, { kind: "water", ml: 5001 }, { kind: "water", ml: 1.5 }, { kind: "water", ml: "330" }, { kind: "caffeine", ml: 5000 }, { kind: "other", ml: 30 }]) assert.equal(parseDrinkInput(body), null);
});

for(const authorLocale of ["en","ja"])test(authorLocale+" a failed atomic drink save does not expose or compensate a partially committed post", async () => {
  let calls = 0;
  const admin = { async rpc(name,args) { calls++; assert.equal(name,"publish_authored_post");assert.equal(args.p_kind,"drink");assert.equal(args.p_author_locale,authorLocale);args=args.p_args;assert.equal(args.p_user_id,"owner");assert.equal(args.p_operation_id,operation.id);assert.equal(args.p_request_key,operation.key);assert.equal(args.p_ml,250);
    assert.equal(args.p_kind,"water"); return {data:null,error:{message:"write failed"}}; },
    from() { throw new Error("No separate post/intake writes are allowed."); } };
  await assert.rejects(postDrink(admin,"owner",parseDrinkInput({tile:0}),"UTC",operation,authorLocale),/could not be saved/);
  assert.equal(calls,1);
});

for(const authorLocale of ["en","ja"])test(authorLocale+" cola tile keeps cola nutrition and server caffeine in the atomic write", async () => {
  let saved;
  const admin = {
    from(table) {
      if(table==='posts'){let zone;return {update(value){zone=value.render_time_zone;return this;},eq(){return this;},is(){return this;},select(){return this;},async maybeSingle(){assert.equal(zone,'UTC');return {data:{render_time_zone:zone},error:null};}};}
      assert.equal(table, "fdc_cache");
      let key;
      return {
        select() { return this; }, eq(_column, value) { key = value; return this; },
        async maybeSingle() {
          assert.equal(key, "fdc-detail-v2:174852");
          const payload=JSON.parse(readFileSync(new URL('./fixtures/plain-drink-usda-records.json',import.meta.url),'utf8'))[2];
          return {data:{response:{kind:'fdc-detail-v2',fdcId:payload.fdcId,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(parseFoodDetail(payload,payload.fdcId))}},error:null};
        },
      };
    },
    async rpc(name, args) { assert.equal(name,"publish_authored_post");assert.equal(args.p_kind,"drink");assert.equal(args.p_author_locale,authorLocale);assert.equal(args.p_args.p_user_id,"owner");assert.equal(args.p_args.p_operation_id,operation.id);assert.equal(args.p_args.p_request_key,operation.key);saved=args.p_args; return { data: "cola-post", error: null }; },
  };
  // Optional rendering is best-effort after the committed atomic save.
  const originalError = console.error; console.error = () => {};
  try { await postDrink(admin, "owner", parseDrinkInput({ tile: 4 }), "UTC",operation,authorLocale); }
  finally { console.error = originalError; }
  assert.equal(saved.p_ml, 330); assert.equal(saved.p_label, "Coca-Cola, can"); assert.equal(saved.p_caffeine_mg, 31);
  assert.ok(Math.abs(saved.p_nutrition.calories-42*(330/US_FL_OZ_ML*30.7)/100)<1e-9,'cola calories use the selected declared mass');
  assert.equal(saved.p_nutrition.micronutrients.find(row => row.nutrientId === 1057).value, 31);
});

test("hydration counts food water once, current unlinked sheet water and local-day cutoff", async () => {
  const intake = [
    { kind: "water", amount: 250, ml: null, label: null, post_id: null, logged_at: "2026-10-28T07:00:00Z" },
    { kind: "water", amount: 330, ml: 330, label: "Water", post_id: "water", logged_at: "2026-10-28T08:00:00Z" },
    { kind: "caffeine", amount: 95, ml: 240, label: "Coffee, cup", post_id: "coffee", logged_at: "2026-10-28T09:00:00Z" },
    { kind: "water", amount: 500, ml: 500, label: "Water", post_id: "later", logged_at: "2026-10-28T10:00:00Z" },
    { kind: "water", amount: 600, ml: 600, label: "Water", post_id: null, logged_at: "2026-10-28T03:00:00Z" },
  ].map(row=>({...row,source:'sheet'}));
  const posts = [
    { id: "water", eaten_at: "2026-10-28T08:00:00Z" },
    { id: "coffee", eaten_at: "2026-10-28T09:00:00Z" },
    { id: "meal", eaten_at: "2026-10-28T07:30:00Z" },
    { id: "previous-day", eaten_at: "2026-10-28T03:00:00Z" },
  ];
  const builder = table => {
    let from = 0, through = 999, columns, ids, cutoff;
    const chain = new Proxy({}, { get: (_, method) => {
      if (method === "then") return resolve => {
        let data = [];
        if (table === "intake_logs") data = columns === "post_id" ? intake.filter(row => ids.includes(row.post_id)) : intake;
        if (table === "posts") data = posts.filter(row => !cutoff || row.eaten_at <= cutoff);
        if (table === "current_post_items") data = [{id:"meal-item",post_id:"meal",portion_grams:100,item_nutrition:{post_item_id:"meal-item",micronutrients:[{nutrientId:1051,unitName:"G",value:420,basis:"portion"}]}}].filter(item => ids.includes(item.post_id));
        if (table === "item_nutrition") data = [{post_item_id:"meal-item",micronutrients:[{nutrientId:1051,unitName:"G",value:420,basis:"portion"}]}];
        resolve({data:data.slice(from,through+1),error:null});
      };
      if (method === "select") return value => { columns=value;return chain; };
      if (method === "in") return (_,value) => { ids=value;return chain; };
      if (method === "lte") return (_,value) => { cutoff=value;return chain; };
      if (method === "range") return (start,end) => { from=start;through=end;return chain; };
      return () => chain;
    } }); return chain;
  };
  const result = await hydrationSoFar({from:builder},"owner","2026-10-28","America/Edmonton","2026-10-28T09:30:00Z");
  assert.deepEqual(result,{drinksMl:820,foodMl:340,totalMl:1160,caffeineMg:95});
});

test("batched cards share a day read, preserve current food water, and apply each drink's own cutoff", async () => {
  const calls = [];
  const posts = [
    {id:"w",eaten_at:"2026-10-28T08:00:00Z"},{id:"c",eaten_at:"2026-10-28T09:00:00Z"},
    {id:"meal1",eaten_at:"2026-10-28T07:30:00Z"},{id:"meal2",eaten_at:"2026-10-28T08:30:00Z"},
  ];
  const drinks = [
    {post_id:"w",kind:"water",amount:330,ml:330,label:"Water",logged_at:posts[0].eaten_at},
    {post_id:"c",kind:"caffeine",amount:95,ml:240,label:"Coffee, cup",logged_at:posts[1].eaten_at},
  ].map(row=>({...row,source:'sheet'}));
  const items = [{id:"i1",post_id:"meal1",portion_grams:100},{id:"i2",post_id:"meal2",portion_grams:50}];
  const nutrition = [
    {post_item_id:"i1",micronutrients:[{nutrientId:1051,nutrientName:"Water",unitName:"G",value:420,basis:"portion"}]},
    {post_item_id:"i2",micronutrients:[{nutrientId:1051,nutrientName:"Water",unitName:"G",value:100,basis:"portion"}]},
  ];
  const builder = table => {
    let columns, filter, offset=0, end=999, cutoff;
    const chain = new Proxy({}, {get:(_,method)=>{
      if(method === "then") return resolve=>{
        calls.push([table,columns]);
        let data = table === "posts" ? posts : table === "intake_logs" ? drinks : table === "current_post_items" ? items.map(item=>({...item,item_nutrition:nutrition.find(row=>row.post_item_id===item.id)})) : nutrition;
        if(filter)data=data.filter(row=>filter[1].includes(row[filter[0]]));
        if(cutoff)data=data.filter(row=>row.eaten_at <= cutoff);
        resolve({data:data.slice(offset,end+1),error:null});
      };
      if(method === "select")return value=>{columns=value;return chain;};
      if(method === "in")return(column,values)=>{filter=[column,values];return chain;};
      if(method === "lte")return(_,value)=>{cutoff=value;return chain;};
      if(method === "range")return(start,last)=>{offset=start;end=last;return chain;};
      return()=>chain;
    }});return chain;
  };
  const result=await getDrinkCardsData({from:builder},"owner",["w","c","non-drink"],"UTC");
  assert.equal(result.w.drinksMl,330);assert.equal(result.w.foodMl,340);assert.equal(result.w.totalMl,670);
  assert.equal(result.c.drinksMl,570);assert.equal(result.c.foodMl,420);assert.equal(result.c.totalMl,990);
  assert.equal(result.w.dayCaffeineMg,0);assert.equal(result.c.dayCaffeineMg,95);
  assert.equal(result["non-drink"],null);
  assert.equal(calls.filter(([table,columns])=>table === "current_post_items" && columns.includes("item_nutrition(")).length,1,"food-water items and nutrition are shared across cards");
  assert.equal(calls.filter(([table])=>table === "item_nutrition").length,0,"nutrition is embedded in the shared current-item read");
});

test("migration 0019 enforces bounds and preserves owner-only access in a rolled-back database transaction", () => {
  assert.ok(process.env.SUPABASE_DB_URL, "SUPABASE_DB_URL is required");
  const script = `\\set ON_ERROR_STOP on
begin;
select exists(select 1 from information_schema.columns where table_schema='public' and table_name='intake_logs' and column_name='ml') as installed \\gset
\\if :installed
\\else
${migration}
\\endif
select gen_random_uuid() as owner, gen_random_uuid() as other \\gset
insert into auth.users(id) values (:'owner'),(:'other');
insert into profiles(id,handle) values (:'owner','drink-'||:'owner'),(:'other','drink-'||:'other');
select set_config('test.owner', :'owner', true);
select create_food_post(:'owner',now(),'Water',330,'{"calories":0,"micronutrients":[{"nutrientId":1051,"nutrientName":"Water","unitName":"G","value":330,"basis":"portion"}]}'::jsonb) as post \\gset
insert into intake_logs(user_id,kind,amount,ml,label,post_id) values (:'owner','water',330,330,'Water',:'post');
select set_config('test.post', :'post', true);
do $t$ begin
  if (select status from posts where id=current_setting('test.post')::uuid) <> 'ready' then raise exception 'water post not ready'; end if;
  if (select n.calories from item_nutrition n join post_items i on i.id=n.post_item_id where i.post_id=current_setting('test.post')::uuid) <> 0 then raise exception 'water calories not zero'; end if;
  begin insert into intake_logs(user_id,kind,amount,ml) values (current_setting('test.owner')::uuid,'water',1,0); raise exception 'ml zero allowed'; exception when check_violation then null; end;
  begin insert into intake_logs(user_id,kind,amount,label) values (current_setting('test.owner')::uuid,'water',1,repeat('x',41)); raise exception 'long label allowed'; exception when check_violation then null; end;
end $t$;
set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'owner','role','authenticated')::text,true);
do $t$ begin
  if (select count(*) from intake_logs) <> 1 then raise exception 'owner cannot read drink'; end if;
  begin update intake_logs set ml=1; if found then raise exception 'update allowed'; end if; exception when insufficient_privilege then null; end;
end $t$;
select set_config('request.jwt.claims',jsonb_build_object('sub',:'other','role','authenticated')::text,true);
do $t$ begin
  if exists(select 1 from intake_logs) then raise exception 'other user read drink'; end if;
  if exists(select 1 from posts where id=current_setting('test.post')::uuid) then raise exception 'other user read post'; end if;
end $t$;
rollback;`;
  const result = spawnSync("psql", ["-X", "-qAt", "--dbname", process.env.SUPABASE_DB_URL], { input: script, encoding: "utf8", timeout: 90000 });
  assert.ifError(result.error); assert.equal(result.status, 0, result.stderr);
});

// This route proof runs only after the migration merge order has been executed and the local production build is served.
// Before that it reports an explicit skip, never substitutes a mocked database for the required route proof.
test("real route logs 250 ml water and 240 ml coffee; hydration excludes drink items and another user sees neither", async context => {
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
  const schema = await admin.from("intake_logs").select("ml").limit(0);
  if (schema.error) { context.skip("0019 not deployed; live route proof waits for its migration/merge order"); return; }
  const origin = process.env.APP_URL;
  if(!origin){context.skip("APP_URL is required for the disposable served route proof");return;}
  assert.ok(["127.0.0.1","localhost"].includes(new URL(origin).hostname));
  await fetch(origin,{signal:AbortSignal.timeout(3000)});
  const cookie = await signInAsTestUser();
  const secondCookie = await signInAsTestUser(2);
  const ids = [];
  const checked=r=>{assert.ifError(r.error);return r.data;};
  const fixtures=JSON.parse(readFileSync(new URL('./fixtures/plain-drink-usda-records.json',import.meta.url),'utf8')).filter(payload=>[171890,174852].includes(payload.fdcId)).map(payload=>({query:`fdc-detail-v2:${payload.fdcId}`,response:{kind:'fdc-detail-v2',fdcId:payload.fdcId,declaredPortionFormat:DECLARED_PORTION_FORMAT,payload:encodeCacheFood(parseFoodDetail(payload,payload.fdcId))}}));
  const prior=checked(await admin.from('fdc_cache').select('*').in('query',fixtures.map(row=>row.query)));
  const read = async (path, second = false) => {
    const response = await fetch(`${origin}${path}`, { headers: { Cookie: second ? secondCookie : cookie }, signal: AbortSignal.timeout(30000) });
    assert.equal(response.status, 200); return response.json();
  };
  try {
    checked(await admin.from('fdc_cache').upsert(fixtures,{onConflict:'query'}));
    let userId;
    const userClient = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
    const signedIn = await userClient.auth.signInWithPassword({ email: process.env.TEST_USER_EMAIL, password: process.env.TEST_USER_PASSWORD });
    assert.ifError(signedIn.error); userId = signedIn.data.user.id;
    const now = new Date().toISOString();
    const before = await hydrationSoFar(admin, userId, dateInZone(now,"UTC"), "UTC", now);
    for (const [kind, ml] of [["water",250],["caffeine",240]]) {
      const response = await fetch(`${origin}/api/intake/post`, { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({time_zone:'UTC',tile:kind==="water"?0:1,ml,operation_id:randomUUID()}), signal: AbortSignal.timeout(90000) });
      assert.equal(response.status,201);
      const saved = await response.json(); ids.push(saved.post_id);
      const { data: post } = await admin.from("posts").select("status").eq("id",saved.post_id).single(); assert.equal(post.status,"ready");
      const { data: row } = await admin.from("intake_logs").select("ml,amount,post_id").eq("post_id",saved.post_id).single();
      assert.equal(row.ml,ml); assert.equal(row.amount, kind === "water" ? 250 : 96);
      assert.deepEqual(await read(`/api/intake/post?post_id=${saved.post_id}&tz=UTC`,true),{drink:null});
      if (kind === "water") {
        const {data: items} = await admin.from("post_items").select("id").eq("post_id",saved.post_id);
        const {data: n} = await admin.from("item_nutrition").select("calories").eq("post_item_id",items[0].id).single(); assert.equal(Number(n.calories),0);
      }
    }
    const after = await hydrationSoFar(admin,userId,dateInZone(new Date(),"UTC"),"UTC",new Date().toISOString());
    assert.equal(after.drinksMl-before.drinksMl,490); assert.equal(after.foodMl,before.foodMl);
    const card = await read(`/api/intake/post?post_id=${ids[1]}&tz=UTC`); assert.equal(card.drink.caffeineMg,96);
    const colaResponse = await fetch(`${origin}/api/intake/post`, { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({time_zone:'UTC', tile: 4,operation_id:randomUUID() }), signal: AbortSignal.timeout(90000) });
    assert.equal(colaResponse.status, 201);
    const cola = await colaResponse.json(); ids.push(cola.post_id);
    const { data: colaIntake } = await admin.from("intake_logs").select("ml,amount,label").eq("post_id", cola.post_id).single();
    assert.deepEqual(colaIntake, { ml: 330, amount: 31, label: "Coca-Cola, can" });
    const invalid = await fetch(`${origin}/api/intake/post`, { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({time_zone:'UTC', tile: 9,operation_id:randomUUID() }) });
    assert.equal(invalid.status, 400);
  } finally {
    checked(await admin.from('fdc_cache').delete().in('query',fixtures.map(row=>row.query)));
    if(prior.length)checked(await admin.from('fdc_cache').upsert(prior,{onConflict:'query'}));
    if (ids.length) {
      const {data: media} = await admin.from("post_media").select("storage_path").in("post_id",ids);
      await admin.from("intake_logs").delete().in("post_id",ids);
      await admin.from("posts").delete().in("id",ids);
      if (media?.length) await admin.storage.from("media").remove(media.map(row=>row.storage_path));
    }
  }
});
