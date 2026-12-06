'use client';
import Link from 'next/link';
import {useTranslations} from 'next-intl';
export default function FeedTabs({view}:{view:'following'|'mine'}){
 const t=useTranslations('social');return <div className="px-screen-x pb-3 pt-1"><nav aria-label={t('feedTitle')} className="flex gap-0.5 rounded-[13px] bg-card p-[3px]">{(['following','mine']as const).map(tab=><Link key={tab} href={tab==='mine'?'/?view=mine':'/?view=following'} aria-current={view===tab?'page':undefined} className={'flex h-9 flex-1 items-center justify-center rounded-[10px] text-[14px] font-semibold '+(view===tab?'bg-white text-text shadow-sm':'text-muted')}>{t(tab==='mine'?'myMeals':'following')}</Link>)}</nav></div>;
}
