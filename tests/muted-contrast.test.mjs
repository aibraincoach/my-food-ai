import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const authored=fs.readFileSync(new URL('../src/lib/theme/tokens.ts',import.meta.url),'utf8');
const css=fs.readFileSync(new URL('../src/lib/theme/tokens.css',import.meta.url),'utf8');
const muted=authored.match(/\bmuted:\s*'(#[0-9a-f]{6})'/i)?.[1];
function luminance(hex){
 const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4);
 return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
}
test('Round 15 muted text meets 4.5:1 on every adopted light surface',()=>{
 assert.ok(muted,'authored muted hex');
 assert.equal(css.match(/--color-muted:\s*(#[0-9a-f]{6})/i)?.[1],muted,'generated CSS uses the authored colour');
 for(const background of['#FAFAF9','#F3F1EC','#F1EEE8','#F1EFEA','#FFFFFF']){
  const a=luminance(muted),b=luminance(background),ratio=(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
  assert.ok(ratio>=4.5,`${muted} on ${background}: ${ratio.toFixed(4)}:1`);
 }
});

// Resolve the actual JSX foreground and nearest solid background, without a browser
// or image renderer. These labels are normal-sized text, so require WCAG AA 4.5:1.
const colors=Object.fromEntries([...authored.matchAll(/(?:'([^']+)'|(\w+)):\s*'(#[0-9a-f]{6})'/gi)].map(m=>[m[1]??m[2],m[3]]));
test('dark text and background CSS colours match their authored tokens',()=>{
 for(const name of ['camera-muted','camera','faint','text']){
  const generated=css.match(new RegExp('--color-'+name+':\\s*(#[0-9a-f]{6})','i'))?.[1];
  assert.equal(generated?.toLowerCase(),colors[name].toLowerCase(),name);
 }
});
function contrast(foreground,background){
 const a=luminance(foreground),b=luminance(background);
 return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
}
function labelColors(file,key){
 const source=fs.readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8');
 const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const matches=[];
 function visit(node){
  if(ts.isCallExpression(node)&&node.expression.getText(ast)==='t'&&node.arguments[0]&&ts.isStringLiteral(node.arguments[0])&&node.arguments[0].text===key)matches.push(node);
  ts.forEachChild(node,visit);
 }
 visit(ast);
 assert.equal(matches.length,1,key+' identifies one label');
 let foreground,background;
 for(let node=matches[0].parent;node;node=node.parent){
  if(!ts.isJsxElement(node))continue;
  const attr=node.openingElement.attributes.properties.find(p=>ts.isJsxAttribute(p)&&p.name.getText(ast)==='className');
  if(!attr?.initializer||!ts.isStringLiteral(attr.initializer))continue;
  for(const name of attr.initializer.text.split(/\s+/)){
   if(!foreground&&name.startsWith('text-')&&colors[name.slice(5)])foreground=colors[name.slice(5)];
   if(!background&&name.startsWith('bg-')&&colors[name.slice(3)])background=colors[name.slice(3)];
  }
 }
 assert.ok(foreground&&background,key+' has solid source colours');
 return {foreground,background};
}
for(const [file,key] of[
 ['LightComposer.tsx','text_post'],
 ['CaptureSheet.tsx','read_by_the_model_from_the_label'],
 ['CaptureSheet.tsx','try_the_code_again'],
])test('dark capture text meets 4.5:1: '+key,()=>{
 const {foreground,background}=labelColors(file,key);
 assert.ok(contrast(foreground,background)>=4.5,`${key}: ${foreground} on ${background}: ${contrast(foreground,background).toFixed(4)}:1`);
});
test('desktop shutter hint override meets 4.5:1 on its camera column',()=>{
 const globalCss=fs.readFileSync(new URL('../src/app/globals.css',import.meta.url),'utf8');
 const selector='.desktop-camera-inner[data-round6-capture]';
 const rule=suffix=>{
  const start=globalCss.indexOf(selector+' '+suffix+' {');
  assert.ok(start>=0,suffix+' rule exists');
  return globalCss.slice(start,globalCss.indexOf('}',start));
 };
 const background=rule('[aria-label="Capture content"]').match(/background:var\(--color-([\w-]+)\)/)?.[1];
 const foreground=rule('.desktop-shutter-row p').match(/color:var\(--color-([\w-]+)\)/)?.[1];
 assert.ok(colors[foreground]&&colors[background],'override uses authored solid colours');
 assert.ok(contrast(colors[foreground],colors[background])>=4.5,`${foreground} on ${background}: ${contrast(colors[foreground],colors[background]).toFixed(4)}:1`);
});
