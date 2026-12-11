import test from 'node:test';
import assert from 'node:assert/strict';
import {countPageSql,pageReceipt,summarizePages,digest} from '../scripts/drink-recompute/service.ts';
const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const meal=n=>({post:{id:id(n)}});
const receipt=(rows,after=null,limit=2)=>{
 const page=pageReceipt(rows.map(meal),after,limit),plan={version:1,page,meals:[],excluded:{protected_meal:rows.length}};
 return {plan,result:{phase:'apply',committed:true,planSha256:digest(plan),page}};
};
test('keyset pages retain500 ceiling and validate cursor before SQL interpolation',()=>{
 assert.match(countPageSql(),/order by p.id limit 500/);
 assert.doesNotMatch(countPageSql(),/<=500/);
 assert.match(countPageSql(id(2),2),new RegExp(`p.id>'${id(2)}'::uuid`));
 for(const size of[0,501,1.1,NaN])assert.throws(()=>countPageSql(null,size),/INVALID_PAGE/);
 assert.throws(()=>countPageSql("';drop table posts;--"),/INVALID_PAGE/);
});
test('two pages, cursor resume and exact-full terminal empty page are accounted without overlap',()=>{
 const first=receipt([1,2]),second=receipt([3],first.plan.page.nextCursor);
 assert.equal(first.plan.page.complete,false);assert.equal(second.plan.page.complete,true);
 assert.deepEqual(summarizePages([first,second]),{pages:2,selected:3,meals:0,items:0,excluded:{protected_meal:3},nextCursor:id(3),complete:true});
 assert.equal(summarizePages([first]).complete,false);
 const fullSecond=receipt([3,4],id(2));const empty=receipt([],id(4));
 assert.equal(summarizePages([first,fullSecond,empty]).complete,true);
 assert.throws(()=>summarizePages([second]),/INVALID_PAGE_CHAIN/);
 assert.throws(()=>summarizePages([first,first]),/INVALID_PAGE_CHAIN/);
 assert.throws(()=>summarizePages([first,second,empty]),/INVALID_PAGE_CHAIN/);
});
test('unordered, duplicate, oversized and nonadvancing server rows refuse a page',()=>{
 for(const[rows,after]of[[[2,1],null],[[1,1],null],[[1,2,3],null],[[2],id(2)]])assert.throws(()=>pageReceipt(rows.map(meal),after,2),/INVALID_PAGE_RESPONSE/);
});
test('a failed later page cannot enter a complete summary or change an earlier committed receipt',()=>{
 const first=receipt([1,2]),before=JSON.stringify(first),second=receipt([3],id(2));
 second.result.committed=false;
 assert.throws(()=>summarizePages([first,second]),/INVALID_PAGE_CHAIN/);
 assert.equal(JSON.stringify(first),before);
 second.result.committed=true;second.result.planSha256='wrong';assert.throws(()=>summarizePages([first,second]),/INVALID_PAGE_CHAIN/);
});
