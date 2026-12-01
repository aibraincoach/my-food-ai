import test from'node:test';import assert from'node:assert/strict';import{getCurrentItems}from'../src/lib/nutrition/totals.ts';
test('independent UI and worker snapshots bind duplicate names consistently when timestamps tie',async()=>{
 const a={id:'a',name:'Coffee',created_at:'2026-12-01',portion_grams:null},b={...a,id:'b'};
 const db=initial=>({from(table){const orders=[];const q={select(){return q;},eq(){return q;},in(){return q;},order(key){orders.push(key);return q;},then(resolve){const rows=table==='current_post_items'?[...initial].sort((x,y)=>{for(const key of orders){const value=String(x[key]).localeCompare(String(y[key]));if(value)return value;}return 0;}):[];return Promise.resolve({data:rows,error:null}).then(resolve);}};return q;}});
 const ui=await getCurrentItems(db([a,b]),'post'),worker=await getCurrentItems(db([b,a]),'post');assert.deepEqual(ui.map(i=>i.id),worker.map(i=>i.id));assert.equal(ui[1].id,'b');assert.equal(worker[1].id,'b');
});
