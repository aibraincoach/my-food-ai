import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminFeedbackTotals,readAdminReportLists,type AdminListedReport} from '@/lib/admin/content';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {
  downReasonLabel,
  feedbackCount,
  feedbackThumbsDownPercent,
  feedbackTotalColumns,
  formatReportDuration,
  numberReportReasonLabel,
  parseWaitBenchmark,
  reportSlowerThanP90,
} from '@/lib/admin/report-present';
import {readWaitTimes} from '@/lib/posts/wait-stats';
import {Icon} from '@/components/ui/Icon';
import {Suspense,type ReactNode} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../console-presentation';

const totalsWindowLabel=(days:number)=>days===7?copy.feedbackTotalsWindowLast7:days===30?copy.feedbackTotalsWindowLast30:String(days);
const mealKindLabel=(kind:string|null)=>kind==='photo'?copy.reportMealKindPhoto:kind==='typed'?copy.reportMealKindTyped:null;

export default function Reports({searchParams}:{searchParams:Promise<Shown>}){
 return <Suspense fallback={<ReportsLoading/>}><ReportsContent searchParams={searchParams}/></Suspense>;
}
function ReportsLoading(){return <ConsoleFrame actor="…" section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="status" className="text-detail text-muted">{copy.reportsLoading}</p></ConsoleFrame>;}
type Shown={down?:string;numbers?:string};
const PAGE=25,shownCount=(raw:string|undefined)=>{const count=Number(raw);return Number.isInteger(count)&&count>=PAGE&&count<=1000?count:PAGE;};
const head='border-b border-line py-3 pr-4 text-[12px] font-semibold text-muted',cell='py-2 pr-4';

function TotalsTable({totals}:{totals:Awaited<ReturnType<typeof readAdminFeedbackTotals>>}){
 const columns=feedbackTotalColumns();
 return <table className="w-full table-fixed text-left text-[13px]">
  <thead><tr><td className={head}/>{columns.map(col=><th key={col.key} scope="col" className={head}>{col.label}</th>)}</tr></thead>
  <tbody>{[7,30].map(days=><tr key={days} className="border-b border-hairline align-top">
   <th scope="row" className="py-4 pr-4 font-semibold">{totalsWindowLabel(days)}</th>
   {columns.map(col=>{const percent=col.key==='thumbs_down'?feedbackThumbsDownPercent(totals,days):null;
    return <td key={col.key} className="py-2 pr-4 tabular-nums"><span className="block text-[24px] font-light leading-[34px] text-text">{feedbackCount(totals,days,col.key)}</span>{percent===null?null:<span className="block text-[12px] text-muted">{copy.feedbackThumbsDownPercent.replace('{percent}',String(percent))}</span>}</td>;})}
  </tr>)}</tbody>
 </table>;
}

/** The same totals on a phone: one block per window, two columns wide. */
function TotalsBlocks({totals}:{totals:Awaited<ReturnType<typeof readAdminFeedbackTotals>>}){
 return <div className="flex flex-col gap-6 desktop:hidden">{[7,30].map(days=><section key={days} data-totals-block>
  <h2 className="text-[13px] font-semibold">{totalsWindowLabel(days)}</h2>
  <dl className="text-[13px]">{feedbackTotalColumns().map(col=>{const percent=col.key==='thumbs_down'?feedbackThumbsDownPercent(totals,days):null;
   return <div key={col.key} className="grid min-h-[48px] grid-cols-2 items-center border-b border-hairline py-1"><dt className="text-muted">{col.label}</dt><dd className="tabular-nums"><span className="block text-[24px] font-light leading-[34px] text-text">{feedbackCount(totals,days,col.key)}</span>{percent===null?null:<span className="block text-[12px] text-muted">{copy.feedbackThumbsDownPercent.replace('{percent}',String(percent))}</span>}</dd></div>;})}</dl>
 </section>)}</div>;
}

function MealTile({report}:{report:AdminListedReport}){
 if(report.photo_id)return /* Private audited proxy; no signed capability escapes the console. */<img src={`/api/admin/meals/${report.post_id}/photos/${report.photo_id}`} alt="" width={48} height={48} loading="lazy" className="size-12 rounded-thumb bg-card object-cover"/>;
 return <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-thumb bg-card text-muted">{report.meal_kind==='photo'?null:<Icon name="pencil" size={18}/>}</span>;
}
function MealLink({report,back}:{report:AdminListedReport;back:string}){
 if(report.meal_deleted)return <span className="text-muted">{copy.mealRemoved}</span>;
 return <Link prefetch={false} className="relative font-semibold underline underline-offset-[3px] after:absolute after:-inset-x-2 after:-inset-y-[13px]" href={report.id?`/admin/reports/${report.id}${back}`:`/admin/posts/${report.post_id}`}>{copy.openMeal}</Link>;
}
const reasonsOf=(report:AdminListedReport)=>report.reasons.length?report.reasons:report.reason&&report.reason!=='none'?[report.reason]:[];
function Reasons({report}:{report:AdminListedReport}){
 const reasons=reasonsOf(report);
 return reasons.length?<ul className="flex flex-wrap items-start gap-1.5 desktop:flex-col desktop:flex-nowrap desktop:pt-0.5">{reasons.map(reason=><li key={reason} className="whitespace-nowrap rounded-pill bg-card px-2.5 py-1 text-[12px] font-semibold leading-[16px]">{downReasonLabel(reason)}</li>)}</ul>:<span className="block text-muted desktop:pt-1">{copy.feedbackTotalNoReason}</span>;
}
function Took({report,bench}:{report:AdminListedReport;bench:ReturnType<typeof parseWaitBenchmark>}){
 if(report.analysis_duration_ms===null)return null;
 const kind=mealKindLabel(report.meal_kind),slow=reportSlowerThanP90(report.analysis_duration_ms,report.meal_kind,bench);
 return <><span className="block font-semibold">{formatReportDuration(report.analysis_duration_ms/1000)}</span>{kind?<span className={'block text-[12px] '+(slow?'text-accent-deep':'text-muted')}>{kind}{slow?' · '+copy.reportSlowerThanP90:null}</span>:null}</>;
}
/** On a phone every report is a card; a table there would have to be moved sideways. */
function ReportCard({report,back,zone,number,children}:{report:AdminListedReport;back:string;zone:string;number?:boolean;children:ReactNode}){
 return <li {...(number?{'data-number-report-card':''}:{'data-report-card':''})} className="flex gap-3 border-b border-hairline py-3 text-[13px] leading-[1.45]">
  {number?null:<div className="shrink-0"><MealTile report={report}/></div>}
  <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
   <p className="flex w-full items-baseline justify-between gap-3"><b className="min-w-0 truncate font-semibold">{person(report)}</b><span className="shrink-0 text-[12px] text-muted"><ConsoleTime value={report.created_at} zone={zone}/></span></p>
   {report.meal_deleted||!report.meal_caption.trim()?null:<p data-report-meal className="line-clamp-2 max-w-full [overflow-wrap:anywhere]">{report.meal_caption.trim()}</p>}
   {children}
   {report.note.trim()?<p className="max-w-full [overflow-wrap:anywhere]">{report.note.trim()}</p>:null}
   <span className="flex min-h-tap items-center"><MealLink report={report} back={back}/></span>
  </div>
 </li>;
}
const person=(report:AdminListedReport)=>report.handle?'@'+report.handle:report.user_id;
function ShowMore({href}:{href:string}){return <Link prefetch={false} scroll={false} href={href} className="mt-3 inline-flex min-h-tap items-center text-[14px] font-semibold underline underline-offset-[3px]">{copy.showMore}</Link>;}

async function ReportsContent({searchParams}:{searchParams:Promise<Shown>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const[{user,role},zone]=await Promise.all([requireOwner(scope.signal),getTimeZone()]);
  const params=await searchParams,down=shownCount(params.down),numbers=shownCount(params.numbers);
  const query=(next:{down:number;numbers:number})=>{const parts=[next.down>PAGE&&'down='+next.down,next.numbers>PAGE&&'numbers='+next.numbers].filter(Boolean);return parts.length?'?'+parts.join('&'):'';},back=query({down,numbers});
  // Every admin reads the reports; only the owner is told the totals (the database refuses them to anyone else).
  const seesTotals=role==='owner';
  let lists:Awaited<ReturnType<typeof readAdminReportLists>>|null=null;let totalsError=false;let totals:Awaited<ReturnType<typeof readAdminFeedbackTotals>>=[];
  let waitBench=parseWaitBenchmark(null);
  try{lists=await readAdminReportLists(down,numbers,scope.signal);}
  catch(error){if(!(error instanceof Error&&error.message==='Reports could not be read.'))throw error;}
  try{
   if(seesTotals)totals=await readAdminFeedbackTotals(scope.signal);
   waitBench=parseWaitBenchmark(await readWaitTimes());
  }catch(error){if(error instanceof Error&&error.message==='Totals could not be read.')totalsError=true;else throw error;}
  if(!lists)return <ConsoleFrame actor={user.email??user.id} section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="alert" className="text-detail text-muted">{copy.reportsLoadFailed}</p></ConsoleFrame>;
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   <div><h1 className="text-title">{copy.allReports}</h1><p className="mt-1 text-[13px] text-muted">{copy.allReportsNote}</p></div>
   {!seesTotals?null:totalsError?<p role="alert" className="text-detail text-muted">{copy.reportsTotalsFailed} <Link prefetch={false} href="/admin/reports" className="underline">{copy.reportsTotalsRetry}</Link></p>:<div><TotalsBlocks totals={totals}/><div className="hidden desktop:block"><TotalsTable totals={totals}/></div><p className="mt-2 text-[12px] leading-[1.5] text-muted">{copy.feedbackTotalsLegend}</p></div>}
   <section>
    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h2 className="text-[17px] font-semibold">{copy.thumbsDownHeading}</h2><p className="text-[12px] text-muted">{copy.slowerNote}</p></div>
    {lists.down.rows.length===0?<p className="py-4 text-[13px] text-muted">{copy.thumbsDownEmpty}</p>:<><ul className="desktop:hidden">{lists.down.rows.map(report=><ReportCard key={report.id??report.post_id} report={report} back={back} zone={zone}><Reasons report={report}/>{report.analysis_duration_ms===null?null:<div><Took report={report} bench={waitBench}/></div>}</ReportCard>)}</ul>
    <div className="hidden overflow-x-auto desktop:block"><table className="w-full min-w-[820px] text-left text-[13px]"><thead><tr><td className={head}/>{[copy.person,copy.reportReasonsCol,copy.mealCol,copy.noteCol,copy.reportTookCol,copy.whenCol].map(label=><th key={label} scope="col" className={head}>{label}</th>)}<td className={head}/></tr></thead><tbody>
     {lists.down.rows.map(report=>{
      return <tr key={report.id??report.post_id} data-report-row className="border-b border-hairline align-top leading-[1.45]">
       <td className="w-[64px] py-2 pr-4"><MealTile report={report}/></td>
       <td className={cell+' pt-3 font-semibold'}>{person(report)}</td>
       <td className={cell+' w-[220px]'}><Reasons report={report}/></td>
       <td className={cell+' min-w-[90px] max-w-[220px] break-words pt-3'}>{report.meal_deleted?copy.mealRemoved:(report.meal_caption.trim()||copy.empty)}</td>
       <td className={cell+' min-w-[120px] max-w-[300px] break-words pt-3'}>{report.note.trim()||copy.empty}</td>
       <td className={cell+' whitespace-nowrap pt-3'}>{report.analysis_duration_ms===null?copy.empty:<Took report={report} bench={waitBench}/>}</td>
       <td className={cell+' min-w-[112px] pt-3'}><ConsoleTime value={report.created_at} zone={zone}/></td>
       <td className={cell+' whitespace-nowrap pt-3'}><MealLink report={report} back={back}/></td>
      </tr>;})}
    </tbody></table></div></>}
    {lists.down.more&&down<1000?<ShowMore href={'/admin/reports'+query({down:Math.min(1000,down+PAGE),numbers})}/>:null}
   </section>
   <section>
    <h2 className="mb-1 text-[17px] font-semibold">{copy.wrongNumbersHeading}</h2>
    {lists.numbers.rows.length===0?<p className="py-4 text-[13px] text-muted">{copy.wrongNumbersEmpty}</p>:<><ul className="desktop:hidden">{lists.numbers.rows.map(report=><ReportCard key={report.id} report={report} back={back} zone={zone} number><p>{numberReportReasonLabel(report.reason)}</p></ReportCard>)}</ul>
    <div className="hidden overflow-x-auto desktop:block"><table className="w-full min-w-[640px] text-left text-[13px]"><thead><tr>{[copy.person,copy.whatIsWrong,copy.noteCol,copy.whenCol].map(label=><th key={label} scope="col" className={head}>{label}</th>)}<td className={head}/></tr></thead><tbody>
     {lists.numbers.rows.map(report=><tr key={report.id} data-number-report-row className="border-b border-hairline align-top leading-[1.45]">
      <td className="py-3 pr-4 font-semibold">{person(report)}</td><td className="py-3 pr-4">{numberReportReasonLabel(report.reason)}</td><td className="max-w-[420px] py-3 pr-4 [overflow-wrap:anywhere]">{report.note.trim()||copy.empty}</td><td className="whitespace-nowrap py-3 pr-4"><ConsoleTime value={report.created_at} zone={zone}/></td><td className="whitespace-nowrap py-3 pr-4"><MealLink report={report} back={back}/></td></tr>)}
    </tbody></table></div></>}
    {lists.numbers.more&&numbers<1000?<ShowMore href={'/admin/reports'+query({down,numbers:Math.min(1000,numbers+PAGE)})}/>:null}
   </section>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}