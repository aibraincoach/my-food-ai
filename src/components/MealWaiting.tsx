'use client';
import {useLocale,useTranslations} from 'next-intl';
import {Shimmer} from '@/components/ui/Shimmer';
import WaitExpectationLines from '@/components/WaitExpectationLines';
import type {Locale} from '@/i18n/locales';
import {formatEnergy} from '@/i18n/format';
import type {FeedPost} from '@/lib/posts/feed';
import {tokens} from '@/lib/theme/tokens';
import {displayAppName} from '@/lib/nutrition/app-name';
import {readPendingItems} from '@/lib/pipeline/pending-items';

/** My meal that has no numbers yet: the same block on Home and on the meal's own page. */
export default function MealWaiting({post,page}:{page?:boolean;post:Parameters<typeof WaitExpectationLines>[0]['post']&{id:string;pendingItems?:unknown}}){
  const t=useTranslations('post'),tn=useTranslations('nutrition'),locale=useLocale() as Locale;
  const pending=readPendingItems((post as FeedPost&{pendingItems?:unknown}).pendingItems);
  return <div data-meal-waiting className="flex flex-col gap-2" role="status" aria-label={t('processingLabel')}>
    {pending.length?pending.map((item,index)=><div key={`${post.id}-${item.name}-${index}`} className="flex items-center justify-between gap-3"><span className="text-[15px]">{displayAppName(item.appName,item.name,tn)}</span>{item.kcal===null?<Shimmer width={44}/>:<span className="text-[13px] text-muted">{formatEnergy(locale,item.kcal)} kcal</span>}</div>):<><Shimmer width={tokens.spacing.tap * 5}/><Shimmer width={tokens.spacing['table-row'] * 10}/></>}
    <WaitExpectationLines page={page} postId={post.id} post={post}/>
  </div>;
}
