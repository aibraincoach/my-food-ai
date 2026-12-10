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
function spans(columns){
 const groups=[];
 for(const x of columns){const last=groups.at(-1);if(last&&x-last[1]<=20)last[1]=x;else groups.push([x,x]);}
 return groups;
}
for(const locale of ['en','ja'])test(`actual ${locale} PNG has three nonoverlapping amount/label pairs on one line`,{skip:locale==='ja'&&!japaneseFont?'Set CARD_JAPANESE_FONT to a local Japanese TTF':false},async()=>{
 const originalFetch=globalThis.fetch;globalThis.fetch=async()=>{throw Error('External font/image requests forbidden');};
 try{
  const response=new ImageResponse(React.createElement(ResultsCard,{...cardTranslators(locale),locale,data:fixture.data,size:1080,fontFamily:'Manrope, Japanese'}),{width:1080,height:1080,fonts});
  const png=PNG.sync.read(Buffer.from(await response.arrayBuffer()));
  const matches=(x,y,color)=>color.every((v,c)=>Math.abs(png.data[(y*png.width+x)*4+c]-v)<1);
  let bottom=0;
  for(let y=880;y<1000;y++)for(let x=88;x<992;x++)if(matches(x,y,[26,25,23])||matches(x,y,[110,106,99]))bottom=y;
  const columns=color=>Array.from({length:904},(_,i)=>i+88).filter(x=>{for(let y=bottom-44;y<=bottom;y++)if(matches(x,y,color))return true;return false;});
  const amounts=spans(columns([26,25,23])),labels=spans(columns([110,106,99]));
  assert.equal(amounts.length,3,'all three amounts share the final line');
  assert.equal(labels.length,3,'all three labels share the final line');
  for(let i=0;i<3;i++){
   assert.ok(amounts[i][1]+2<labels[i][0],`pair ${i+1} has a visible amount/label gap`);
   if(i<2)assert.ok(labels[i][1]<amounts[i+1][0],`pair ${i+1} ends before the next amount`);
  }
 }finally{globalThis.fetch=originalFetch;}
});
