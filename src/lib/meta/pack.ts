import sharp from 'sharp';
import {packPrompt,packSchema,packSchemaJa} from '@/lib/prompts/spark/pack';
import type {NeedsInput} from '@/lib/pipeline/needs-input';
import {readJapaneseName} from '@/lib/foods/japanese-name';
import {createResponse,MetaApiError} from './client';
import {checkWording} from '@/lib/pipeline/wording-check';
import {abortSignals} from '@/lib/cancellation';
import type {IdentifiedItem,IdentifyRegion} from './spark';

export interface PackReading {name:string;nameJa:string|null;amount:{value:number;unit:'g'|'ml'}|null;bottleSizes:number[]}
/** Packs read in one meal. A table full of bottles isn't worth a call for each. */
const MAX_PACKS=3,PACK_READ_MS=20_000;
const positive=(value:unknown,max:number):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=1&&value<=max;

export function parsePack(raw:unknown):PackReading{
 const pack=raw as {name?:unknown;name_ja?:unknown;amount?:{value?:unknown;unit?:unknown}|null;bottle_sizes?:unknown}|null;
 if(typeof pack?.name!=='string'||!pack.name.trim()||pack.name.length>200||/[\0\p{Surrogate}]/u.test(pack.name)||!Array.isArray(pack.bottle_sizes))throw new MetaApiError(500,'The pack could not be read.');
 const {amount}=pack,sizes=[...new Set(pack.bottle_sizes.filter(size=>positive(size,5000)).map(Math.round))].sort((a,b)=>a-b).slice(0,3);
 return {name:pack.name.trim(),nameJa:readJapaneseName(pack.name_ja),amount:amount&&positive(amount.value,5000)&&(amount.unit==='g'||amount.unit==='ml')?{value:amount.value,unit:amount.unit}:null,
  bottleSizes:sizes.length>1&&sizes.at(-1)!>=sizes[0]*1.5?sizes:[]};
}

async function packPhoto(image:Uint8Array,box:IdentifyRegion['box']):Promise<Uint8Array>{
 const {width=0,height=0}=await sharp(image).metadata(),padX=(box.right-box.left)*0.05,padY=(box.bottom-box.top)*0.05;
 const left=Math.max(0,Math.floor(box.left-padX)),top=Math.max(0,Math.floor(box.top-padY)),right=Math.min(width,Math.ceil(box.right+padX)),bottom=Math.min(height,Math.ceil(box.bottom+padY));
 return right-left<2||bottom-top<2?image:new Uint8Array(await sharp(image).extract({left,top,width:right-left,height:bottom-top}).jpeg({quality:90}).toBuffer());
}

async function readPack(images:Uint8Array[],item:IdentifiedItem,signal:AbortSignal):Promise<PackReading>{
 const out=await createResponse({model:'muse-spark-1.3',reasoning:{effort:'minimal'},instructions:packPrompt,input:[{type:'message',role:'user',content:[{type:'input_text',text:JSON.stringify({pack:item.name})},...images.map(image=>({type:'input_image',image_url:`data:image/jpeg;base64,${Buffer.from(image).toString('base64')}`}))]}],text:{format:{type:'json_schema',name:'pack',strict:true,schema:item.name_ja?packSchemaJa:packSchema}},max_output_tokens:2048},{signal});
 if(out.refusal||out.status!=='completed'||!out.outputText)throw new MetaApiError(500,'The pack could not be read.');
 return parsePack(JSON.parse(out.outputText));
}

/** The printed amount replaces an estimate of about one whole pack, not of some biscuits out of it or of several cans. */
function wholePack(item:IdentifiedItem,amount:PackReading['amount']):Partial<IdentifiedItem>{
 if(!amount||item.portionGrams===null||item.portionGrams<amount.value/2||item.portionGrams>amount.value*2)return{};
 if(/^\s*(?:[2-9]|\d{2,}\s*(?:x|cans|bottles|packs|cartons)|two|three|four|five|six|half|0?\.\d|1\/)/i.test(item.portionText??''))return{};
 return{portionGrams:amount.value,portionText:`${amount.value} ${amount.unit}`};
}

/** Names packed items from the words on their packs. A pack that can't be read keeps the name and amount it had: this never fails a meal. */
export async function readPacks(photos:Uint8Array[],items:IdentifiedItem[],regions:IdentifyRegion[],asked:NeedsInput|null,caption:string|null,read:typeof readPack=readPack):Promise<{items:IdentifiedItem[];needsInput:NeedsInput|null}>{
 const packed=items.filter(item=>item.packed&&!item.wine).slice(0,MAX_PACKS);
 if(!packed.length)return{items,needsInput:asked};
 const budget=abortSignals.scope([],PACK_READ_MS);
 const readings=new Map(await Promise.all(packed.map(async item=>{
  // Regions are measured on the first photo. A pack without one can be in any of them.
  const box=regions.find(region=>region.index===item.regionIndex)?.box;
  try{return [item,await read(box?[await packPhoto(photos[0],box)]:photos,item,budget.signal)] as const;}
  catch{return [item,null] as const;}
 })).finally(()=>budget.dispose()));
 let needsInput=asked;
 const saysAmount=/\d\s*(?:(?:ml|cl|l|litres?|liters?|oz|g)(?![a-z])|ミリ|リットル|グラム)/i.test((caption??'').normalize('NFKC'));
 const named=items.map(item=>{
  const pack=readings.get(item);if(!pack)return item;
  if(!needsInput&&!saysAmount&&!pack.amount&&pack.bottleSizes.length)needsInput={question:'Which size was the bottle?'+(checkWording(pack.name,'en').ok?` ${pack.name}`:''),short:'Clarification needed',options:pack.bottleSizes.map(size=>`${size} ml`)};
  // The Japanese name finds the Japanese record: it must say what the pack says, or not be used.
  const {name_ja,...rest}=item,ja=pack.nameJa??(pack.name===item.name?name_ja:undefined);
  return {...rest,...(name_ja&&ja?{name_ja:ja}:{}),name:pack.name,...wholePack(item,pack.amount)};
 });
 return{items:named,needsInput};
}
