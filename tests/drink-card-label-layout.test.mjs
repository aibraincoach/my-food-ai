import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import React from 'react';
import {ImageResponse} from 'next/og.js';
import {PNG} from 'pngjs';
import {ResultsCard} from '../src/components/ResultsCard.tsx';
import {cardTranslators} from './fixtures/card-translators.mjs';
const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/english-card-png.json',import.meta.url))).cases[1];
const fonts=await Promise.all([300,400,500,600].map(async weight=>({name:'Manrope',data:await fs.readFile(new URL(`../src/assets/fonts/Manrope-${weight}.ttf`,import.meta.url)),weight,style:'normal'})));
// Explicit local font keeps the real Japanese render independent of font downloads.
const japaneseFont=await fs.readFile(process.env.CARD_JAPANESE_FONT??'/usr/share/fonts/google-droid-sans-fonts/DroidSansJapanese.ttf').catch(error=>{if(error.code==='ENOENT')return null;throw error;});
if(japaneseFont)fonts.push({name:'Japanese',data:japaneseFont,weight:400,style:'normal'});
for(const locale of ['en','ja'])for(const size of [375,1080])test(`actual ${locale} ${size}px PNG keeps all amount/label pairs apart when wrapped`,{skip:locale==='ja'&&!japaneseFont?'Set CARD_JAPANESE_FONT to a local Japanese TTF':false},async()=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('External font/image requests forbidden');};
 try{
  // Supersample the small card to measure thin glyphs without changing layout.
  const rasterScale=size===375?3:1;
  const card=ResultsCard({...cardTranslators(locale),locale,data:fixture.data,size,fontFamily:'Manrope, Japanese'});
  const element=React.cloneElement(card,{style:{...card.props.style,transform:`scale(${rasterScale})`,transformOrigin:'top left'}});
  const response=new ImageResponse(element,{width:size*rasterScale,height:size*rasterScale,fonts});
  const png=PNG.sync.read(Buffer.from(await response.arrayBuffer()));
  const matches=(x,y,color)=>color.every((v,c)=>png.data[(y*png.width+x)*4+c]===v);
  let bottom=0;
  for(let y=Math.floor(png.height*.7);y<png.height;y++)for(let x=0;x<png.width;x++)if(matches(x,y,[26,25,23])||matches(x,y,[110,106,99]))bottom=y;
  const inkRows=[];
  for(let y=Math.max(0,Math.floor(bottom-150*size*rasterScale/1080));y<=bottom;y++)if(Array.from({length:png.width},(_,x)=>x).some(x=>matches(x,y,[26,25,23])||matches(x,y,[110,106,99])))inkRows.push(y);
  const rows=[];
  for(const y of inkRows){const last=rows.at(-1);if(last&&y-last[1]<=3)last[1]=y;else rows.push([y,y]);}
  let pairs=0;
  for(const [top,bottom] of rows){
   const columns=color=>Array.from({length:png.width},(_,i)=>i).filter(x=>{for(let y=top;y<=bottom;y++)if(matches(x,y,color))return true;return false;});
   // Scale the inter-glyph tolerance, keeping separate amount/label groups.
   const groups=columns=>{const result=[];for(const x of columns){const last=result.at(-1);if(last&&x-last[1]<=20*size*rasterScale/1080)last[1]=x;else result.push([x,x]);}return result;};
   const amounts=groups(columns([26,25,23])),labels=groups(columns([110,106,99]));
   assert.equal(amounts.length,labels.length,'each line contains complete pairs');
   for(let i=0;i<amounts.length;i++){
    assert.ok(amounts[i][1]<labels[i][0],`pair ${pairs+i+1} has a visible amount/label gap`);
    if(i<amounts.length-1)assert.ok(labels[i][1]<amounts[i+1][0],'label ends before next amount');
   }
   pairs+=amounts.length;
  }
  assert.equal(pairs,3,'all three amount/label pairs are visible');
 }finally{globalThis.fetch=originalFetch;}
});
