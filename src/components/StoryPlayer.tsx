"use client";
import {formatTotalEnergy,hasMixedTrace} from '@/lib/nutrition/totals';
import {useLocale,useTranslations} from 'next-intl';
import {formatDate,formatNutrient,formatNumber} from '@/i18n/format';
import { nutritionGaps, gapSentence} from "@/lib/nutrition/totals";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {useDeviceTimeZone} from "@/components/LocalTime";
import {formatLocalTime} from "@/lib/time/local";
import Link from "next/link";
import { intakeLine } from "@/lib/intake/intake";
import { tokens } from "@/lib/theme/tokens";
import { dateInZone, shiftDay, type DayPost, type LoggedDay } from "@/lib/posts/days";
import { daySummaryView } from "@/lib/posts/day-summary";
import { ResultsCard } from "@/components/ResultsCard";
import { Icon } from "@/components/ui/Icon";
import MedEntries from "@/components/MedEntries";
import { usePhotoRetry } from "@/lib/media/photo-retry";

// #1848: one meal photo with the shared retry (1 s, 3 s, 8 s at the same
// address). While a try waits the box stays empty; after the last try fails the
// caller's existing fallback shows instead.
function StoryPhoto({src,alt,className,fallback}:{src:string;alt:string;className:string;fallback:ReactNode}) {
  const retry=usePhotoRetry(src);
  if(retry.failed)return <>{fallback}</>;
  if(retry.retrying)return <div className={className+" bg-card"} aria-hidden="true"/>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={retry.key} src={src} onError={retry.onError} onLoad={retry.onLoad} alt={alt} className={className}/>;
}

function subscribeWidth(listener: () => void) {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}
const readWidth = () => Math.min(tokens.spacing.phone, window.innerWidth);
const serverWidth = () => tokens.spacing.phone;

export function dayPostName(post:Pick<DayPost,'items'|'caption'>,emptyLabel:string):string {
  const names=[...new Set(post.items.map(item=>item.name.trim()).filter(Boolean))];
  return names.join(' · ')||post.caption.trim()||emptyLabel;
}

export default function StoryPlayer({ day, zone, onClose, onDay, cell }: { day: LoggedDay; zone: string; onClose: () => void; onDay: (date: string) => void; cell: () => DOMRect | undefined }) {
 const tn=useTranslations('nutrition'),tc=useTranslations('card');
  useEffect(()=>{const refresh=()=>onDay(day.date);window.addEventListener('post-deleted',refresh);window.addEventListener('meds-changed',refresh);return()=>{window.removeEventListener('post-deleted',refresh);window.removeEventListener('meds-changed',refresh);};},[day.date,onDay]);
  const clockZone=useDeviceTimeZone();
  const locale=useLocale(),t=useTranslations("days");
  const width = useSyncExternalStore(subscribeWidth, readWidth, serverWidth);
  const dialog = useRef<HTMLDialogElement>(null);
  const story = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scrollStart = useRef(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const gesture = useRef(false);
  const gestureMode = useRef<"scroll" | "dismiss" | "horizontal" | null>(null);
  const closing = useRef(false);
  const [drag, setDrag] = useState(0);
  const [pick, setPick] = useState<string>("totals");
  const slide = pick === "totals" ? day.posts.length : Math.max(0, day.posts.findIndex(entry => entry.id === pick));
  const setSlide = (index: number) => setPick(index >= day.posts.length ? "totals" : day.posts[index].id);
  const today = dateInZone(new Date(), zone);
  const previous = shiftDay(day.date, -1), next = shiftDay(day.date, 1);
  const post = day.posts[slide];
  const daySummary = daySummaryView(day);
  const gap=gapSentence(nutritionGaps(day.totals),tn,locale);
  const time = (value: string) => clockZone ? formatLocalTime(locale,value,clockZone) : "";
  const title = formatDate(locale,new Date(`${day.date}T12:00:00Z`),"UTC",{ weekday: "long", month: "short", day: "numeric" });
  const weekday = formatDate(locale,new Date(`${day.date}T12:00:00Z`),"UTC",{ weekday: "long" });
  const month = formatDate(locale,new Date(`${day.date}T12:00:00Z`),"UTC",{ month: "long" });
  const previousLabel = formatDate(locale,new Date(`${previous}T12:00:00Z`),"UTC",{ weekday: "short", month: "short", day: "numeric" });
  const nextLabel = formatDate(locale,new Date(`${next}T12:00:00Z`),"UTC",{ weekday: "short" });
  useEffect(() => {
    const element = dialog.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (!element?.open) element?.showModal();
    return () => { element?.close(); document.body.style.overflow = previousOverflow; };
  }, []);
  const close = async () => {
    if (closing.current) return;
    closing.current = true;
    const element = story.current, target = cell();
    if (element) {
      const left = (window.innerWidth - width) / 2;
      const scale = 1 - 0.14 * Math.min(drag / 150, 1);
      const transform = target
        ? `translate(${target.left - left}px, ${target.top}px) scale(${target.width / width}, ${target.height / element.offsetHeight})`
        : `translateY(${tokens.spacing.tap}px) scale(0.86)`;
      const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220;
      try { await element.animate([{ transform: `translate(${(width - width * scale) / 2}px, ${drag}px) scale(${scale})`, transformOrigin: "top left" }, { transform, opacity: 0, borderRadius: tokens.radii.tile, transformOrigin: "top left" }], { duration, easing: "ease-in", fill: "forwards" }).finished; } catch {}
    }
    onClose();
  };
  const adjacent = (date: string) => { if (date <= today && !closing.current) onDay(date); };
  const release = (x: number, y: number) => {
    const origin = start.current; start.current = null; setDragging(false);
    if (!origin) return;
    const dx = x - origin.x, dy = y - origin.y;
    if (gestureMode.current !== "scroll" && gestureMode.current !== "dismiss" && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) { gesture.current = true; adjacent(dx < 0 ? next : previous); }
    else if (gestureMode.current === "dismiss" && dy > 120) { gesture.current = true; void close(); }
    else if (Math.abs(dy) > 10 || Math.abs(dx) > 10) { gesture.current = true; setDrag(0); }
  };
  return <dialog ref={dialog} role="dialog" aria-modal="true" aria-label={t("mealsOnDate",{date:title})} onCancel={event => { event.preventDefault(); void close(); }}
    className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 text-surface backdrop:bg-transparent">
    <div className="absolute inset-0 bg-text" style={{ opacity: 0.32 * (1 - Math.min(drag / 300, 1)) }} />
    <div ref={story} className="relative mx-auto flex h-dvh w-full max-w-phone flex-col overflow-hidden bg-text pt-safe pb-safe"
      style={{ transform: `translateY(${drag}px) scale(${1 - 0.14 * Math.min(drag / 150, 1)})`, transformOrigin: "top center", borderRadius: drag ? tokens.spacing["field-h"] - tokens.spacing.grid * 2 : 0, boxShadow: drag ? tokens.colors["shadow-story"] : undefined, transition: dragging ? undefined : "transform 220ms ease", touchAction: "none" }}
      onPointerDown={event => { if (event.button !== 0) return; gesture.current = false; gestureMode.current = null; scrollStart.current = content.current?.scrollTop ?? 0; start.current = { x: event.clientX, y: event.clientY }; }}
      onPointerMove={event => {
        const origin = start.current;
        if (!origin) return;
        const dy = event.clientY - origin.y, dx = event.clientX - origin.x;
        if (!gestureMode.current) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) <= 10) return;
          gestureMode.current = Math.abs(dx) > Math.abs(dy) ? "horizontal" : dy > 0 && scrollStart.current <= 0 ? "dismiss" : "scroll";
        }
        gesture.current = true;
        event.currentTarget.setPointerCapture(event.pointerId);
        if (gestureMode.current === "dismiss") { setDragging(true); setDrag(Math.max(0, dy)); }
        else if (gestureMode.current === "scroll" && content.current) content.current.scrollTop = scrollStart.current - dy;
      }}
      onPointerUp={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        release(event.clientX, event.clientY);
      }} onPointerCancel={event => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        start.current = null; gestureMode.current = null; setDragging(false); setDrag(0);
      }}
      onClickCapture={event => { if (gesture.current) { event.preventDefault(); event.stopPropagation(); } }}>
      <div className="flex gap-1" style={{ padding: `${tokens.spacing.grid * 2}px ${tokens.spacing["sheet-top"]}px 0` }} aria-label={t("slidePosition",{current:formatNumber(locale,slide+1,{useGrouping:false}),total:formatNumber(locale,day.posts.length+1,{useGrouping:false})})}>
        {Array.from({ length: day.posts.length + 1 }, (_, index) => <button type="button" key={index} aria-label={t("showSlide",{number:formatNumber(locale,index+1,{useGrouping:false})})} onClick={() => setSlide(index)} className={`flex-1 bg-surface ${index > slide ? "opacity-30" : ""}`} style={{ height: tokens.border.hairline * 2 }} />)}
      </div>
      <header className="flex shrink-0 items-center justify-between" style={{ padding: `${tokens.spacing["tooltip-y"]}px ${tokens.spacing["sheet-top"]}px 0 ${tokens.spacing["tooltip-y"]}px` }}>
        <button type="button" onClick={() => { void close(); }} className="flex min-h-tap items-center text-body"><Icon name="back" size={tokens.radii.pill} strokeWidth={tokens.icon.strongStroke} />{month}</button>
        <h1 className="text-body font-semibold">{title}</h1>
        <button type="button" onClick={() => { void close(); }} aria-label={t("closeDay")} className="flex size-tap items-center justify-center"><Icon name="close" size={tokens.radii.pill} /></button>
      </header>
      <div ref={content} className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto" style={{ paddingBottom: tokens.spacing.tap, touchAction: "none" }}
        onClick={event => {
          if (gesture.current || (event.target as HTMLElement).closest("a,button,summary")) return;
          const rect = event.currentTarget.getBoundingClientRect(), fraction = (event.clientX - rect.left) / rect.width;
          if (fraction < 1 / 3) adjacent(previous);
          else if (fraction > 2 / 3) adjacent(next);
          else setSlide(Math.min(slide + 1, day.posts.length));
        }}>
        {post ? <div className="mt-auto flex shrink-0 flex-col gap-7">
          <div className="aspect-square w-full shrink-0 overflow-hidden">
            {post.photoUrl ? (
              <StoryPhoto src={post.photoUrl} alt={post.caption || t("mealImage")} className="h-full w-full object-cover" fallback={<ResultsCard trace={post.totals.trace} traceOnly={post.totals.traceOnly} mext={post.items.some(item=>item.source_ref?.startsWith('mext:'))} t={tc} tn={tn} locale={locale} gap={gapSentence(nutritionGaps(post.totals),tn,locale,[],false)} size={width} time={clockZone?formatDate(locale,new Date(post.eatenAt),clockZone,{hour:'numeric',minute:'2-digit'}):''} calories={post.totals.calories} protein={post.totals.protein_g} carbs={post.totals.carbs_g} fat={post.totals.fat_g} items={post.items.map(item => ({ name: item.name, grams: item.portion_grams == null ? null : Number(item.portion_grams) }))} />} />
            ) : <ResultsCard trace={post.totals.trace} traceOnly={post.totals.traceOnly} mext={post.items.some(item=>item.source_ref?.startsWith('mext:'))} t={tc} tn={tn} locale={locale} gap={gapSentence(nutritionGaps(post.totals),tn,locale,[],false)} size={width} time={clockZone?formatDate(locale,new Date(post.eatenAt),clockZone,{hour:'numeric',minute:'2-digit'}):''} calories={post.totals.calories} protein={post.totals.protein_g} carbs={post.totals.carbs_g} fat={post.totals.fat_g} items={post.items.map(item => ({ name: item.name, grams: item.portion_grams == null ? null : Number(item.portion_grams) }))} />}
          </div>
          <div className="px-screen-x"><p className="text-body">{post.caption}</p><p className="mt-1 text-meta text-faint">{time(post.eatenAt)}</p></div>
        </div> : <div className="mt-auto flex shrink-0 flex-col gap-7 px-screen-x">
          <div><p className="mb-3 text-detail text-faint">{t("consumedOn",{weekday})}</p><p className="flex items-baseline gap-2"><span className="text-display-day tabular-nums">{formatTotalEnergy(day.totals,tn,locale)}</span><span className="text-month font-normal text-faint">kcal</span></p>{hasMixedTrace(day.totals)?<p className="text-meta text-faint">{tn('includesTraceAmounts')}</p>:null}<p className="mt-2 text-meta text-faint">{daySummary.key==='consumedSoFarSummary'?t('storyWaitingSummary',{count:daySummary.params.count,waiting:formatNumber(locale,daySummary.params.waiting??0,{useGrouping:false})}):daySummary.key==='waitingDatabaseSummary'?t('waitingDatabaseSummary',{count:daySummary.params.count}):t('mealCount',{count:day.posts.length,pending:day.pending?'yes':'no',unfinished:formatNumber(locale,day.pending,{useGrouping:false})})}</p>{daySummary.notice?<p className="mt-1 text-meta text-faint">{t(daySummary.notice.key,{count:daySummary.notice.count})}</p>:null}{(day.entries?.length??0)>0&&<p className="mt-1 text-meta text-faint" data-meds-count>{t("medsCount",{amount:formatNumber(locale,day.entries!.length,{useGrouping:false})})}</p>}</div>
          <div className="grid grid-cols-3 pt-4" style={{ borderTop: `${tokens.border.hairline}px solid ${tokens.colors.surface}`, borderTopColor: `color-mix(in srgb, ${tokens.colors.surface} 14%, transparent)` }}>
            {([[day.totals.protein_g, "protein"], [day.totals.carbs_g, "carbs"], [day.totals.fat_g, "fat"]] as const).map(([value, word]) => <div key={word}><p className="text-day-macro tabular-nums">{day.totals.traceOnly?.includes(`${word}_g`)?tn('trace'):`${formatNutrient(locale,value)} g`}</p><p className="text-meta text-faint">{t(word)}</p></div>)}
          </div>
          {Boolean(gap)&&<details data-day-nutrition-disclosure className="text-meta text-faint"><summary className="cursor-pointer">{tn('knownValues')}</summary><p className="mt-2">{gap}</p></details>}
          {day.intake === null ? <p role="alert" className="text-meta text-faint">{t("drinksLoadFailed")}<button type="button" className="ml-2 min-h-tap text-surface" onClick={() => onDay(day.date)}>{t("tryAgain")}</button></p> : intakeLine(day.intake,{caffeineUnavailable:tn('caffeineUnavailable')}) ? <p className="text-meta text-faint tabular-nums">{intakeLine(day.intake,{caffeineUnavailable:tn('caffeineUnavailable')})}</p> : null}
          <div className="grid grid-cols-3 gap-2">{day.posts.map(entry => <Link key={entry.id} href={`/posts/${entry.id}`} className="min-w-0">
            <div className="flex aspect-square items-center justify-center overflow-hidden rounded-thumb bg-card text-text">
              {entry.photoUrl ? (
                <StoryPhoto src={entry.photoUrl} alt={entry.caption || t("mealImage")} className="h-full w-full object-cover" fallback={<span className="line-clamp-3 px-2 text-center text-detail">{dayPostName(entry,t("mealImage"))}</span>} />
              ) : <span className="line-clamp-3 px-2 text-center text-detail">{dayPostName(entry,t("mealImage"))}</span>}
            </div>
            <p className="mt-1 flex justify-between gap-1 text-label text-faint tabular-nums"><span>{time(entry.eatenAt)}</span><span>{formatTotalEnergy(entry.totals,tn,locale)} kcal{hasMixedTrace(entry.totals)?<span className="block text-label">{tn('includesTraceAmounts')}</span>:null}</span></p>
          </Link>)}</div>
          {(day.waiting?.length??0)>0&&<div className="flex flex-col">{day.waiting!.map(meal=><Link key={meal.id} href={`/?post=${meal.id}`} className="flex items-center justify-between gap-3 border-b border-hairline py-2 text-meta text-faint"><span className="min-w-0 truncate">{meal.name||t("mealImage")}</span><span className="shrink-0">{time(meal.eatenAt)} · {t("waitingRowLabel")}</span></Link>)}</div>}
          <MedEntries entries={day.entries??[]} zone={zone} tone="dark"/>
        </div>}
        <nav className="flex items-center justify-between px-screen-x text-meta text-muted" aria-label={t("adjacentDays")}>
          <button type="button" className="min-h-tap" onClick={() => adjacent(previous)}>‹ {previousLabel}</button><span>{t("swipeDownClose")}</span><button type="button" disabled={next > today} className="min-h-tap disabled:text-faint" onClick={() => adjacent(next)}>{nextLabel} ›</button>
        </nav>
      </div>
    </div>
  </dialog>;
}
