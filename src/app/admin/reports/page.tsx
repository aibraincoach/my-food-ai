import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminFeedbackTotals,readAdminReports,type AdminReportListRow} from '@/lib/admin/content';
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
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../console-presentation';

const totalsWindowLabel=(days:number)=>days===7?copy.feedbackTotalsWindowLast7:days===30?copy.feedbackTotalsWindowLast30:String(days);
const mealKindLabel=(kind:string|null)=>kind==='photo'?copy.reportMealKindPhoto:kind==='typed'?copy.reportMealKindTyped:null;

export default function Reports({searchParams}:{searchParams:Promise<{before?:string;stack?:string}>}){
 return <Suspense fallback={<ReportsLoading/>}><ReportsContent searchParams={searchParams}/></Suspense>;
}
function ReportsLoading(){return <ConsoleFrame actor="…" section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="status" className="text-detail text-muted">{copy.reportsLoading}</p></ConsoleFrame>;}
function parseStack(raw:string|undefined):string[]{if(!raw)return [];try{const v=JSON.parse(raw);return Array.isArray(v)&&v.every(x=>typeof x==='string')?v:[];}catch{return [];}}

function TotalsTable({totals}:{totals:Awaited<ReturnType<typeof readAdminFeedbackTotals>>}){
 const columns=feedbackTotalColumns();
 return <table className="w-full text-left text-detail">
  <thead>
   <tr>
    <th scope="col" className="border-b border-hairline py-3 pr-3 font-normal text-muted"/>
    {columns.map((col)=><th key={col.key} scope="col" className="border-b border-hairline py-3 pr-3 font-normal text-muted">{col.label}</th>)}
   </tr>
  </thead>
  <tbody>
   {[7,30].map((days)=><tr key={days} className="border-b border-hairline align-top">
    <th scope="row" className="py-3 pr-3 font-semibold">{totalsWindowLabel(days)}</th>
    {columns.map((col)=>{
     const count=feedbackCount(totals,days,col.key);
     const percent=col.key==='thumbs_down'?feedbackThumbsDownPercent(totals,days):null;
     const showPercent=col.key==='thumbs_down'&&percent!==null;
     return <td key={col.key} className="py-3 pr-3 tabular-nums">
      {count}
      {showPercent?<span className="mt-1 block text-meta text-muted">{copy.feedbackThumbsDownPercent.replace('{percent}',String(percent))}</span>:null}
     </td>;
    })}
   </tr>)}
  </tbody>
 </table>;
}

async function ReportsContent({searchParams}:{searchParams:Promise<{before?:string;stack?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const[{user},zone]=await Promise.all([requireOwner(scope.signal),getTimeZone()]);
  const params=await searchParams;const before=params.before??null;const stack=parseStack(params.stack);
  let result:{reports:AdminReportListRow[];nextCursor:string|null};let loadError=false;let totalsError=false;let totals:Awaited<ReturnType<typeof readAdminFeedbackTotals>>=[];
  let waitBench=parseWaitBenchmark(null);
  try{result=await readAdminReports(null,before,false,scope.signal);}
  catch(error){if(error instanceof Error&&error.message==='Reports could not be read.'){loadError=true;result={reports:[],nextCursor:null};}else{throw error;}}
  try{
   totals=await readAdminFeedbackTotals(scope.signal);
   waitBench=parseWaitBenchmark(await readWaitTimes());
  }catch(error){if(error instanceof Error&&error.message==='Totals could not be read.')totalsError=true;else throw error;}
  if(loadError)return <ConsoleFrame actor={user.email??user.id} section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="alert" className="text-detail text-muted">{copy.reportsLoadFailed}</p></ConsoleFrame>;
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   <h1 className="text-title">{copy.allReports}</h1>
   <p>{copy.allReportsNote}</p>
   {totalsError?<p role="alert" className="text-detail text-muted">{copy.reportsTotalsFailed} <Link prefetch={false} href="/admin/reports" className="underline">{copy.reportsTotalsRetry}</Link></p>:<div className="overflow-x-auto py-4"><TotalsTable totals={totals}/><p className="mt-3 text-detail text-muted">{copy.feedbackTotalsLegend}</p></div>}
   {result.reports.length===0?<p>{copy.reportsEmpty}</p>:<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.reportedBy,copy.whatIsWrong,copy.reportReasonsCol,copy.mealCol,copy.noteCol,copy.reportTookCol,copy.whenCol,''].map((label,index)=><th key={label||index} scope="col" className="border-b border-hairline py-4 pr-4 font-normal text-muted">{label}</th>)}</tr></thead><tbody>
    {result.reports.map(report=>{
     const reasonList=(report.reasons?.length?report.reasons:[report.reason]).map((value)=>downReasonLabel(value)).join(', ');
     const tookSeconds=report.analysis_duration_ms===null?null:Math.max(1,Math.round(report.analysis_duration_ms/1000));
     const kindLabel=mealKindLabel(report.meal_kind);
     const slow=reportSlowerThanP90(report.analysis_duration_ms,report.meal_kind,waitBench);
     return <tr key={report.id} className="border-b border-hairline align-top">
     <td className="py-4 pr-4">{report.handle?'@'+report.handle:report.user_id}</td>
     <td className="py-4 pr-4">{report.kind==='numbers'?numberReportReasonLabel(report.reason):copy.empty}</td>
     <td className="py-4 pr-4">{report.kind==='down'?reasonList:copy.empty}</td>
     <td className="py-4 pr-4">{report.meal_deleted?copy.mealRemoved:(report.meal_caption.trim()||copy.empty)}</td>
     <td className="max-w-[420px] py-4 pr-4 [overflow-wrap:anywhere]">{report.note.trim()||copy.empty}</td>
     <td className="py-4 pr-4">{tookSeconds===null?copy.empty:<span>{formatReportDuration(tookSeconds)}{kindLabel?<span className="mt-1 block text-meta text-muted">{kindLabel}{slow?<span className="text-[#c62828]"> · {copy.reportSlowerThanP90}</span>:null}</span>:null}</span>}</td>
     <td className="py-4 pr-4"><ConsoleTime value={report.created_at} zone={zone}/></td>
     <td className="py-4 pr-4"><Link prefetch={false} className="inline-flex min-h-tap items-center underline" href={`/admin/reports/${report.id}${before?'?back='+encodeURIComponent(before)+(stack.length?'&stack='+encodeURIComponent(JSON.stringify(stack)):''):''}`}>{report.meal_deleted?copy.mealRemoved:copy.openMeal}</Link></td>
    </tr>;})}
   </tbody></table></div>}
   <nav className="flex justify-between py-4" aria-label={copy.pages}>{before?(()=>{const last=stack.at(-1);const rest=stack.slice(0,-1);const prev=last?'/admin/reports?before='+encodeURIComponent(last)+(rest.length?'&stack='+encodeURIComponent(JSON.stringify(rest)):''):'/admin/reports'+(rest.length?'?stack='+encodeURIComponent(JSON.stringify(rest)):'');return <Link prefetch={false} href={prev} className="inline-flex min-h-tap items-center underline">{copy.previous}</Link>;})():<span/>}{result.nextCursor?<Link prefetch={false} href={`/admin/reports?before=${encodeURIComponent(result.nextCursor)}&stack=${encodeURIComponent(JSON.stringify([...stack,before??'']))}`} className="inline-flex min-h-tap items-center underline">{copy.next}</Link>:<span/>}</nav>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}