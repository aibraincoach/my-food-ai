"use client";
import {useLocale,useTranslations} from 'next-intl';
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDesktop } from "@/lib/ui/use-desktop";
import { ARROW_GUTTER, ResultsCard } from "@/components/ResultsCard";
import { type NutritionLike, type Numeric } from "@/lib/nutrition/totals";
import { tokens } from "@/lib/theme/tokens";
import { localizeCardData, cardDataFromRow, type CardData } from "@/lib/pipeline/card-data";
import type { FeedCardPost } from "@/lib/posts/feed";
import type { DrinkCardData } from "@/lib/intake/hydration";

export type CardNutritionItem = NutritionLike & { name: string; portion_grams: Numeric };
function subscribeClock(listener: () => void) {
  window.addEventListener("focus", listener);
  window.addEventListener("pageshow", listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.removeEventListener("focus", listener);
    window.removeEventListener("pageshow", listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

// Both the server and the first hydrated render omit the clock. The browser then
// formats the actual instant in its own zone; a server's zone never leaks into it.
export default function LiveNutritionCard({ items, eatenAt, drink, data, post }: { post?: FeedCardPost; items: CardNutritionItem[]; eatenAt: string; drink?: DrinkCardData | null; data?: CardData }) {
  const locale=useLocale(),t=useTranslations('card'),tn=useTranslations('nutrition');
  const ref = useRef<HTMLDivElement>(null);
  const desktop = useDesktop();
  const [width, setWidth] = useState<number>(tokens.spacing.phone);
  const time = useSyncExternalStore(subscribeClock, () => {
    const date = new Date(eatenAt);
    return Number.isFinite(date.getTime()) ? date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" }) : "";
  }, () => "");
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const hydration = drink ? { totalMl: drink.totalMl, drinksMl: drink.drinksMl, foodMl: drink.foodMl, caffeineMg: drink.dayCaffeineMg ?? drink.caffeineMg } : undefined;
  const cardData = post ? cardDataFromRow({ ...post, drink, ...(hydration ? { dayHydration: hydration } : {}) },locale,{t:t,tn})
    : drink ? { ...cardDataFromRow({ items, eatenAt, drink, dayHydration: hydration },locale,{t:t,tn}), footer:data?.wording?localizeCardData(data,locale,{t:t,tn}).footer:data?.footer }
    : data?.wording ? localizeCardData(data,locale,{t:t,tn}) : cardDataFromRow({ items, eatenAt, drink },locale,{t:t,tn});
  return <div ref={ref} className="aspect-square w-full overflow-hidden bg-card" aria-label={t('summary')}>
    <ResultsCard t={t} tn={tn} locale={locale} size={width} time={time} data={cardData} gutter={desktop ? ARROW_GUTTER : 0} />
  </div>;
}
