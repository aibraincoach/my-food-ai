import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function files(dir) {
 if (!fs.existsSync(dir)) return [];
 return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);
}
function unreferenced(root) {
 const sources=['package.json',...['tests','scripts','docs'].flatMap(d=>files(path.join(root,d)))].map(p=>path.resolve(root,p)).filter(p=>fs.existsSync(p)&&/\.(?:mjs|js|ts|tsx|json|md|sh)$/.test(p)).map(p=>({file:p,text:fs.readFileSync(p,'utf8')}));
 return fs.readdirSync(path.join(root,'scripts')).filter(n=>n.endsWith('.mjs')).filter(n=>{
  const escaped=n.replace(/[.*+?^$()|{}[\]\\]/g,'\\$&');
  const reference=new RegExp('(^|[^\\w.-])'+escaped+'(?![\\w.-])');
  return !sources.some(s=>s.file!==path.join(root,'scripts',n)&&reference.test(s.text));
 }).sort();
}
test('each top-level script has a caller, documentation reference or README reason',()=>{
 assert.deepEqual(unreferenced(process.cwd()),[]);
});
test('an unlisted, unreferenced script fails even if it names itself',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mfa-script-reference-'));
 try {
  fs.mkdirSync(path.join(root,'scripts'));fs.writeFileSync(path.join(root,'package.json'),'{}');
  fs.writeFileSync(path.join(root,'scripts','supported.mjs'),'// supported.mjs');
  fs.writeFileSync(path.join(root,'scripts','README.md'),'| supported.mjs | A supported hand-run check | A retained fixture |');
  assert.deepEqual(unreferenced(root),[]);
  fs.writeFileSync(path.join(root,'scripts','unlisted.mjs'),'// Run unlisted.mjs');
  assert.deepEqual(unreferenced(root),['unlisted.mjs']);
  fs.writeFileSync(path.join(root,'scripts','seed.mjs'),'// no caller');
  fs.mkdirSync(path.join(root,'docs'));fs.writeFileSync(path.join(root,'docs','example.md'),'Run reseed.mjs');
  assert.deepEqual(unreferenced(root),['seed.mjs','unlisted.mjs']);
  fs.appendFileSync(path.join(root,'docs','example.md'),'\nnode scripts/seed.mjs');
  assert.deepEqual(unreferenced(root),['unlisted.mjs']);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
