import styles from './wine-styles.json';
export const CHAMPAGNE_TYPICAL_ABV=12;
export type WineColour='red'|'white'|'rose'|'sparkling';
export type WineLabel={producer:string|null;wine_name:string|null;vintage:string|null;grape_or_style:string|null;abv:number|null;printed_colour:WineColour|null};
export type WineMetadata={styleKey:string|null;printedStyle:string|null;printedAbv:number|null;printedColour:WineColour|null;abvSource:'printed'|'typical'|'unknown';labelReadable:boolean};
const text=(v:unknown)=>typeof v==='string'&&v.trim().length>=2&&v.trim().length<=70?v.trim():null;
const colour=(v:unknown):WineColour|null=>['red','white','rose','sparkling'].includes(String(v))?v as WineColour:null;
export function readWineLabel(value:unknown):WineLabel|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const r=value as Record<string,unknown>;
 return{producer:text(r.producer),wine_name:text(r.wine_name),vintage:typeof r.vintage==='string'&&/^(?:[12]\d{3}|NV)$/i.test(r.vintage.trim())?r.vintage.trim():null,grape_or_style:text(r.grape_or_style),abv:typeof r.abv==='number'&&Number.isFinite(r.abv)&&r.abv>=5&&r.abv<=25?r.abv:null,printed_colour:colour(r.printed_colour)};
}
const normalize=(v:string)=>v.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[・／/]/g,' ').replace(/\s+/g,' ').trim();
export const WINE_STYLES=styles;
export function wineStyle(value:string|null){return value?styles.find(s=>s.aliases.some(a=>normalize(a)===normalize(value)))??null:null;}
export function wineName(label:WineLabel){return label.producer&&label.wine_name?[label.producer,label.wine_name,label.vintage].filter(Boolean).join(' '):'Wine (label unreadable)';}
export function wineVolume(caption:string|null){return /half[ -]?bottle|ハーフボトル/i.test(caption??'')?375:(/^(?:(?:a|one|whole)\s+)?bottle(?:\s+of\b.*)?[.!。]?$/i.test((caption??'').trim())||/^(?:ワイン)?ボトル(?:1本|一本)?[。！]?$/u.test((caption??'').trim()))?750:150;}
export function wineMetadata(label:WineLabel):WineMetadata{
 const style=wineStyle(label.grape_or_style);
 return{styleKey:style?.key??null,printedStyle:label.grape_or_style,printedAbv:label.abv,printedColour:label.printed_colour,abvSource:label.abv!==null?'printed':style?.key==='champagne'?'typical':'unknown',labelReadable:!!(label.producer&&label.wine_name)};
}
export function readWineMetadata(value:unknown):WineMetadata|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const r=value as WineMetadata;
 if((r.styleKey!==null&&!styles.some(s=>s.key===r.styleKey))||!['printed','typical','unknown'].includes(r.abvSource)||typeof r.labelReadable!=='boolean'||(r.abvSource==='typical'&&r.styleKey!=='champagne'))return null;
 const printedAbv=typeof r.printedAbv==='number'&&r.printedAbv>=5&&r.printedAbv<=25?r.printedAbv:null;
 if(r.abvSource==='printed'&&printedAbv===null)return null;
 return{styleKey:r.styleKey,printedStyle:text(r.printedStyle),printedColour:colour(r.printedColour),printedAbv,abvSource:r.abvSource,labelReadable:r.labelReadable};
}
