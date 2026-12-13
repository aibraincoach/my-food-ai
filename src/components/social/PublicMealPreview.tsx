'use client';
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
 card,priority=false,detail=false,exampleLabel,relativeTime,
}:{card:SharedCard;priority?:boolean;detail?:boolean;exampleLabel?:string;relativeTime?:string}) {
 const content=<>
  <div className="flex min-h-[52px] items-center gap-2 px-screen-x text-[14px]">
   <Avatar handle={card.handle} publicUrl={card.avatar_url} sizePx={32}/>
   <span className="font-semibold" data-i18n-stored="handle">{card.handle}</span>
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
   {exampleLabel&&<span className="absolute left-3 top-3 inline-flex min-h-[26px] items-center rounded-full border border-hairline bg-surface px-2.5 text-[12px] font-semibold">{exampleLabel}</span>}
  </div>
  <PublicMealNumbers card={card}/>
 </>;
 return detail?content:<Link href={'/social/'+card.id} className="block">{content}</Link>;
}
