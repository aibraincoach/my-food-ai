'use client';
import {hasNumbers,numbersOf} from '@/lib/social/shared-numbers';
import {SharedNumbersBox} from './SharedNumbers';
import ExampleMark from './ExampleMark';
import Link from 'next/link';
import {useLocale,useTranslations} from 'next-intl';
import Avatar from '@/components/Avatar';
import {LocalTime} from '@/components/LocalTime';
import Carousel from '@/components/Carousel';
import type {SharedCard} from '@/lib/social/read';
import type {Locale} from '@/i18n/locales';
import {formatNutrition,formatTotalEnergy,sumNutrition} from '@/lib/nutrition/totals';
export function PublicMealNumbers({card}:{card:SharedCard}){const t=useTranslations('nutrition'),locale=useLocale()as Locale,totals=sumNutrition(card.items);return <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-screen-x py-3"><p className="whitespace-nowrap"><span className="text-[28px] font-normal tracking-[-1px]">{formatTotalEnergy(totals,t,locale)}</span><span className="ml-1 text-[12px] text-muted">kcal</span></p><p className="text-[12px]">{(['protein_g','carbs_g','fat_g']as const).map((key,i)=><span key={key}>{i>0?' · ':''}{formatNutrition(totals[key],t,locale)} g {t((['protein','carbs','fat']as const)[i])}</span>)}</p></div>;}
export default function PublicMealPreview({
 card,priority=false,detail=false,relativeTime,
}:{card:SharedCard;priority?:boolean;detail?:boolean;relativeTime?:string}) {
 const social=useTranslations('social'),content=<>
  <div className="flex min-h-[52px] items-center gap-2 px-screen-x text-[14px]">
   <Avatar handle={card.handle} publicUrl={card.avatar_url} sizePx={32}/>
   <span className="font-semibold" data-i18n-stored="handle">{card.handle}</span>
   {card.example&&<ExampleMark subject="meal"/>}
   <span className="text-muted" aria-hidden="true">·</span>
   <span className="text-[12px] text-muted">{relativeTime?
    <time dateTime={card.eaten_at}>{relativeTime}</time>:<LocalTime value={card.eaten_at}/>}</span>
  </div>
  <div className="relative aspect-square w-full overflow-hidden">
   {detail?
    <Carousel slides={card.photos.map(photo=>({...photo,width:photo.width??undefined,height:photo.height??undefined}))}
     caption={card.caption} postId={card.id} modelCommentId={null} fingerprint={null} nutrition={null} readOnly priority/>:
    <img src={card.photos[0].url} alt="" width={card.photos[0].width??1080} height={card.photos[0].height??1080}
     loading={priority?'eager':'lazy'} decoding="async" className="size-full object-cover"/>}
  </div>
  {hasNumbers(card)?<PublicMealNumbers card={card}/>:numbersOf(card)==='coming'&&<div className="px-screen-x py-3"><SharedNumbersBox numbers={numbersOf(card)}>{null}</SharedNumbersBox></div>}
  {numbersOf(card)==='updating'&&<p className="px-screen-x pb-3 text-label text-muted">{social('numbersUpdating')}</p>}
 </>; return detail?content:<Link href={'/social/'+card.id} className="block">{content}</Link>;
}
