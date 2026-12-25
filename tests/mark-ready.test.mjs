// node --import tsx --test tests/mark-ready.test.mjs
import assert from "node:assert/strict";
import test from "node:test";

function fakeAdmin({ ready = true } = {}) {
  const calls = [];
  return {
    calls,
    from(table){assert.equal(table,'current_post_items');const q={select(){return q},eq(){return q},order(){return q},then(resolve){return Promise.resolve({data:[],error:null}).then(resolve)}};return q;},
    rpc: async (name, args) => {
      calls.push(name);
      if(name==='sync_item_drinks'){assert.deepEqual(args.p_rows,[]);return{data:null,error:null};}
      if (name === "mark_post_ready") { assert.equal(args.p_job_id, "job"); return { data: ready, error: null }; }
      if (name === "save_ready_meal") { assert.equal(args.p_post_id,"post"); assert.equal(ready,true,"an unpublished meal cannot be saved"); return {data:null,error:null}; }
      throw new Error(`unexpected rpc ${name}`);
    },
  };
}

test("a meal is marked ready by the database alone, with no picture drawn or stored (#1434)", async () => {
  const { markReady } = await import("../src/lib/pipeline/persist.ts");
  const admin = fakeAdmin();
  assert.equal(await markReady("post", admin, "job"), true);
  assert.deepEqual(admin.calls, ["sync_item_drinks", "mark_post_ready", "save_ready_meal"]);
});

test("a meal that cannot be completed still reports not ready", async () => {
  const { markReady } = await import("../src/lib/pipeline/persist.ts");
  const original = console.error;
  console.error = () => {};
  try {
    const admin=fakeAdmin({ready:false});
    assert.equal(await markReady("post",admin,"job"),false);
    assert.deepEqual(admin.calls,["sync_item_drinks","mark_post_ready"],"a failed publication must not save a meal");
  } finally { console.error = original; }
});

test("a failure to save readiness still surfaces (and retries) rather than being swallowed", async () => {
  const { markReady } = await import("../src/lib/pipeline/persist.ts");
  const original = console.error;
  console.error = () => {};
  const admin = { ...fakeAdmin(), rpc: async (name) => name==="sync_item_drinks"?{data:null,error:null}: { data: null, error: { message: "down" }, status: 503 } };
  try { await assert.rejects(markReady("post", admin, "job"), (error) => error.status === 503); } finally { console.error = original; }
});
