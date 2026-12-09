import test from 'node:test';import assert from 'node:assert/strict';
import {createRequire} from 'node:module';const require=createRequire(import.meta.url);const {default:robots}=require('../src/app/robots.ts'),{default:sitemap}=require('../src/app/sitemap.ts');
// Robots uses the longest matching path; an Allow wins only at equal specificity.
function permitted(path){const rules=robots().rules,items=[...rules.allow.map(value=>({value,allow:true})),...rules.disallow.map(value=>({value,allow:false}))].filter(row=>path.startsWith(row.value)).sort((a,b)=>b.value.length-a.value.length||Number(b.allow)-Number(a.allow));return items[0]?.allow??true;}
test('public home, legal and meal-feed paths are crawlable while private API/person/post paths stay closed',()=>{
 for(const path of ['/','/privacy','/terms','/welcome','/m/public-meal','/s/public-share','/p/v2/public-image','/icons/icon.png','/_next/static/app.js'])assert.equal(permitted(path),true,path);
 for(const path of ['/api','/api/public-feed','/api/profile','/posts','/posts/private','/people','/people/private','/profile','/admin','/profile/settings','/admin/private'])assert.equal(permitted(path),false,path);
});
test('robots advertises a sitemap containing the public front door and legal pages without private paths',()=>{
 const url=new URL(robots().sitemap);assert.equal(url.pathname,'/sitemap.xml');
 const entries=sitemap().map(entry=>new URL(entry.url));for(const path of ['/','/privacy','/terms','/welcome'])assert.ok(entries.some(entry=>entry.pathname===path),path);
 assert.ok(entries.every(entry=>entry.origin===url.origin));assert.ok(entries.every(entry=>!/^\/(api|posts|people)(\/|$)/.test(entry.pathname)));
});
