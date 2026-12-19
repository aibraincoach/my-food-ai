"use client";
import {useLocale,useTranslations} from "next-intl";
import {calendarDayValues} from "@/i18n/days";
import {formatDate,formatEnergy,formatNumber} from "@/i18n/format";
import type {Locale} from "@/i18n/locales";
import {useDesktop} from "@/lib/ui/use-desktop";

import {  nutritionGaps, gapSentence} from "@/lib/nutrition/totals";
import { tokens } from "@/lib/theme/tokens";
import type { MonthSummary } from "@/lib/posts/days";

export function monthName(locale:Locale,month: string, year = false) {
  return formatDate(locale,new Date(`${month}-01T12:00:00Z`),"UTC", { month: "long", ...(year ? { year: "numeric" } : {}) });
}

export default function MonthGrid({ month, summary, today, selected, onDay, onOpenDay }: { month: string; summary: MonthSummary; today: string; selected?: string; onDay: (date: string, cell: HTMLElement) => void; onOpenDay?: (date:string)=>void }) {
 const tn=useTranslations('nutrition');
  const locale=useLocale(),t=useTranslations("days");
  const desktop=useDesktop();
  const gap=gapSentence(nutritionGaps({missing:{calories:[...new Set(summary.days.flatMap(day=>day.missing??[]))]}},["calories"]),tn,locale);
  const monthMeds=summary.days.reduce((sum,day)=>sum+(day.meds??0),0);
  const first = new Date(`${month}-01T12:00:00Z`);
  const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return <section aria-label={monthName(locale,month, true)} data-month={month} id={`month-${month}`} className="desktop:w-full" onKeyDown={event=>{
    if(!matchMedia('(min-width:1024px)').matches||event.defaultPrevented||event.metaKey||event.ctrlKey||event.altKey||(event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"],[role="combobox"]')||!(event.target as HTMLElement).closest('button[data-day]'))return;
    if(event.key==='Enter'&&onOpenDay){const cell=(event.target as HTMLElement).closest<HTMLButtonElement>('button[data-day]');if(cell?.dataset.day){event.preventDefault();onOpenDay(cell.dataset.day);}return;}
    const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:event.key==='ArrowDown'?7:event.key==='ArrowUp'?-7:0;
    if(!step)return;event.preventDefault();
    const buttons=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-day]'));
    const index=buttons.indexOf(event.target as HTMLButtonElement);const target=buttons[Math.max(0,Math.min(buttons.length-1,index+step))];target?.focus();

  }}>
    <div className="flex items-baseline justify-between px-screen-x" style={{ paddingBottom: tokens.spacing.grid + tokens.spacing.grid / 2 }}>
      <h2 className="text-month desktop:text-[22px]">{monthName(locale,month, true)}</h2><span className="flex flex-col items-end text-meta text-muted tabular-nums"><span>{t("postedCount",{count:summary.posted,amount:formatNumber(locale,summary.posted)})}</span>{monthMeds>0&&<span data-month-meds>{t("medsCount",{amount:formatNumber(locale,monthMeds,{useGrouping:false})})}</span>}</span>
    </div>
    {gap ? <details data-nutrition-disclosure className="px-screen-x text-meta text-muted"><summary className="cursor-pointer">{tn('knownValues')}</summary><p className="mt-2">{gap}</p></details> : null}
    <div style={{ paddingInline: tokens.spacing["tooltip-x"] }}>
      <div className="grid grid-cols-7 gap-1 pb-1" aria-hidden="true">{Array.from({length:7},(_,index)=>formatDate(locale,Date.UTC(2026,10,1+index),"UTC",{weekday:"narrow"})).map((label, index) => <span key={index} className="text-center text-bubble text-faint">{label}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: first.getUTCDay() }, (_, index) => <span key={`blank-${index}`} />)}
        {Array.from({ length: count }, (_, index) => {
          const date = `${month}-${String(index + 1).padStart(2, "0")}`;
          const day = summary.days.find(entry => entry.day === date);
          const enabled = Boolean((day||desktop) && date <= today);
          const outlined = date === today || date === selected;
          return <button type="button" key={date} data-day={date} disabled={!enabled} aria-pressed={desktop?date===selected:undefined} tabIndex={!day&&!desktop?-1:0} onFocus={event=>{if(matchMedia("(min-width:1024px)").matches)onDay(date,event.currentTarget);}} onClick={event => { if(day || matchMedia("(min-width:1024px)").matches)onDay(date, event.currentTarget); }}
            aria-label={t("cellSummary",calendarDayValues(locale,date,day,tn))}
            className={`flex min-w-0 flex-col justify-between rounded-tile text-left desktop:!h-[100px] desktop:focus-visible:outline-2 desktop:focus-visible:outline-text ${day?"bg-card":""} ${date===selected?"desktop:bg-text desktop:text-white desktop:[&>span]:text-white":""} ${date > today ? "text-faint" : "text-text"}`}
            style={{ height: tokens.spacing.tap, padding: `${tokens.spacing.grid}px ${tokens.calendar.padding}px`, border: outlined ? `${tokens.calendar.border}px solid ${tokens.colors.text}` : `${tokens.calendar.border}px solid transparent` }}>
            <span className="text-label font-medium leading-none desktop:text-[13px]">{formatNumber(locale,index + 1)}</span>
            <span className="flex w-full items-center justify-between gap-1"><span className="text-cell-kcal text-muted tabular-nums desktop:text-[12px]">{day?.ready ? day.traceOnly?tn('trace'):`${formatEnergy(locale,day.kcal)}` : day?.intake ? t("drank") : ""}{day?.trace?.length&&!day.traceOnly?<span className="block whitespace-normal text-[8px] leading-tight">{tn('includesTraceAmounts')}</span>:null}</span>{day?.meds?<span data-meds-mark aria-hidden="true" className="inline-block h-[5px] w-[11px] shrink-0 -rotate-45 rounded-full border border-current text-muted"/>:null}</span>
          </button>;
        })}
      </div>
    </div>
  </section>;
}
