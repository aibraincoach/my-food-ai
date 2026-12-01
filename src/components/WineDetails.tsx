"use client";
import {displayItemName,itemAppName} from '@/lib/nutrition/app-name';
import{useLocale,useTranslations}from'next-intl';
import{readResolution}from'@/lib/nutrition/resolution';
import{CHAMPAGNE_TYPICAL_ABV,WINE_STYLES}from'@/lib/intake/wine-label';
import type{DetailItem}from'@/lib/posts/items';
export default function WineDetails({items}:{items:DetailItem[]}){
 const locale=useLocale(),t=useTranslations('post'),tn=useTranslations('nutrition');
 return <>{items.map(item=>{
  const wine=readResolution(item.resolution)?.wine;
  if(!wine)return itemAppName(item)?.key==='wineLabelUnreadable'?<p key={item.id} className="px-inset py-2 text-detail text-muted">{t('wineLabelUnreadable')}</p>:null;
  const style=WINE_STYLES.find(s=>s.key===wine.styleKey),name=style?(locale==='ja'?style.nameJa:style.nameEn):null;
  return <section key={item.id} className="space-y-1 px-inset py-2 text-detail">
   <p className="font-medium">{displayItemName(item,tn)}</p>
   {!wine.labelReadable&&<p className="text-muted">{t('wineLabelUnreadable')}</p>}
   <p className="text-muted">{wine.abvSource==='printed'?t('winePrintedAbv',{abv:wine.printedAbv!}):wine.abvSource==='typical'?t('wineTypicalAbv',{abv:CHAMPAGNE_TYPICAL_ABV,style:name!}):t('wineAlcoholUnknown')}</p>
   {style&&<><p>{t('wineGeneralNotes',{style:name!})}</p><p className="text-muted">{(locale==='ja'?style.notesJa:style.notesEn).join(locale==='ja'?'、':'; ')}</p><a href={style.source} target="_blank" rel="noreferrer" className="underline text-muted">{t('wineNotesSource')}</a></>}
  </section>;
 })}</>;
}
