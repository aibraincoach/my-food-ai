'use client';
import {useLocale,useTranslations} from 'next-intl';
import Link from 'next/link';
import {Icon} from '@/components/ui/Icon';
import type {SharedCard} from '@/lib/social/read';
import type {Locale} from '@/i18n/locales';
import {formatPortion} from '@/i18n/format';
import {formatCalories} from '@/lib/nutrition/totals';
import {displayAppName,itemAppName} from '@/lib/nutrition/app-name';
import PublicMealPreview from './PublicMealPreview';
export default function ExampleMeal({card,getStarted,signedIn}:{card:SharedCard;getStarted:string;signedIn:boolean}){
 const t=useTranslations('social'),tn=useTranslations('nutrition'),locale=useLocale()as Locale;
 return <main className="pb-[calc(88px+env(safe-area-inset-bottom))]"><header className="flex min-h-top-safe items-center px-screen-x"><Link href={signedIn?'/':'/welcome'} aria-label={t('feedTitle')} className="flex min-h-tap min-w-tap items-center"><Icon name="back"/></Link></header><PublicMealPreview card={card} detail/><div className="px-screen-x"><p className="mb-4 rounded-field bg-field p-3 text-[13px]">{t('exampleNote',{handle:card.handle})}</p><h2 className="text-[13px] text-muted">{t('photoCredit')}</h2>{card.photos.map((photo,index)=><p key={index} className="mb-4 text-[13px]">{photo.credit?.author}<span aria-hidden="true"> · </span><a href={photo.credit?.licence_url} rel="license noreferrer" className="underline">{photo.credit?.licence}</a><span aria-hidden="true"> · </span><a href={photo.credit?.source_url} rel="noreferrer" className="underline">{t('sourceLink')}</a></p>)}<h2 className="py-2 text-[13px] text-muted">{t('whatWasEaten')}</h2>{card.items.map(item=><div key={item.id} className="flex items-baseline gap-3 border-b border-hairline py-3 text-[14px]"><span className="min-w-0 flex-1" data-i18n-stored="item">{displayAppName(itemAppName(item),item.name,tn)}</span><span className="whitespace-nowrap text-muted">{formatPortion(locale,item.portion_grams)}</span><span className="whitespace-nowrap">{formatCalories(item.calories,tn,locale)} kcal</span></div>)}</div>{!signedIn&&<div className="fixed inset-x-0 bottom-0 mx-auto max-w-phone bg-surface-94 px-screen-x pb-[calc(16px+env(safe-area-inset-bottom))] pt-3 desktop:max-w-[640px]"><Link href="/first-meal" className="flex min-h-[52px] items-center justify-center gap-2 rounded-field bg-text font-semibold text-surface"><Icon name="camera" size={18}/>{getStarted}</Link></div>}</main>;
}
