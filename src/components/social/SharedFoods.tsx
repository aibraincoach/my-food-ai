import {useLocale,useTranslations} from 'next-intl';
import type {SharedCard} from '@/lib/social/read';
import type {Locale} from '@/i18n/locales';
import {formatPortion} from '@/i18n/format';
import {formatCalories} from '@/lib/nutrition/totals';
import {displayAppName,itemAppName} from '@/lib/nutrition/app-name';
/** What was eaten, food by food. */
export default function SharedFoods({items}:{items:SharedCard['items']}){
 const t=useTranslations('social'),tn=useTranslations('nutrition'),locale=useLocale()as Locale;
 return <><h2 className="py-2 text-[13px] text-muted">{t('whatWasEaten')}</h2>{items.map(item=><div key={item.id} className="flex items-baseline gap-3 border-b border-hairline py-3 text-[14px]"><span className="min-w-0 flex-1" data-i18n-stored="item">{displayAppName(itemAppName(item),item.name,tn)}</span><span className="whitespace-nowrap text-muted">{formatPortion(locale,item.portion_grams)}</span><span className="whitespace-nowrap">{formatCalories(item.calories,tn,locale)} kcal</span></div>)}</>;
}
