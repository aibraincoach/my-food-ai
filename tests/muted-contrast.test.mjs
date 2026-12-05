import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
