import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminFeedbackTotals,readAdminReports,type AdminReportListRow} from '@/lib/admin/content';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../console-presentation';
import postCopy from '../../../../messages/en.json';

const downReasonLabel=(reason:string)=>{
 const key=`estimateReason_${reason}` as keyof typeof postCopy.postMenu;
 return typeof postCopy.postMenu[key]==='string'?postCopy.postMenu[key]:copy.reportReasonOther;
};
const reasonLabel=(reason:string)=>reason==='high'?copy.reportReasonHigh:reason==='low'?copy.reportReasonLow:reason==='wrong_food'?copy.reportReasonWrongFood:reason==='whole_meal'?copy.reportReasonWholeMeal:reason==='too_slow'||reason==='wrong_numbers'||reason==='confusing'||reason==='other'?downReasonLabel(reason):copy.reportReasonOther;
const totalLabel=(key:string)=>key==='thumbs_up'?copy.feedbackTotalThumbsUp:key==='thumbs_down'?copy.feedbackTotalThumbsDown:key==='too_slow_only'?copy.feedbackTotalTooSlow:key==='data_wrong'?copy.feedbackTotalDataWrong:key==='other_reason'?copy.feedbackTotalOther:key==='no_reason'?copy.feedbackTotalNoReason:key;
const totalsWindowLabel=(days:number)=>days===7?copy.feedbackTotals7Days:days===30?copy.feedbackTotals30Days:String(days);
const formatTotalsRow=(label:string,count:number)=>copy.feedbackTotalsRow.replace('{label}',label).replace('{count}',String(count));
const formatReportTook=(seconds:number,kind:string|null)=>kind?copy.reportTookSecondsKind.replace('{seconds}',String(seconds)).replace('{kind}',kind):copy.reportTookSeconds.replace('{seconds}',String(seconds));

export default function Reports({searchParams}:{searchParams:Promise<{before?:string;stack?:string}>}){
 return <Suspense fallback={<ReportsLoading/>}><ReportsContent searchParams={searchParams}/></Suspense>;
}
function ReportsLoading(){return <ConsoleFrame actor="…" section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="status" className="text-detail text-muted">{copy.reportsLoading}</p></ConsoleFrame>;}
function parseStack(raw:string|undefined):string[]{if(!raw)return [];try{const v=JSON.parse(raw);return Array.isArray(v)&&v.every(x=>typeof x==='string')?v:[];}catch{return [];}}
async function ReportsContent({searchParams}:{searchParams:Promise<{before?:string;stack?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const[{user},zone]=await Promise.all([requireOwner(scope.signal),getTimeZone()]);
  const params=await searchParams;const before=params.before??null;const stack=parseStack(params.stack);
  let result:{reports:AdminReportListRow[];nextCursor:string|null};let loadError=false;let totalsError=false;let totals:Awaited<ReturnType<typeof readAdminFeedbackTotals>>=[];
  try{result=await readAdminReports(null,before,false,scope.signal);}
  catch(error){if(error instanceof Error&&error.message==='Reports could not be read.'){loadError=true;result={reports:[],nextCursor:null};}else{throw error;}}
  try{totals=await readAdminFeedbackTotals(scope.signal);}catch(error){if(error instanceof Error&&error.message==='Totals could not be read.')totalsError=true;else throw error;}
  if(loadError)return <ConsoleFrame actor={user.email??user.id} section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="alert" className="text-detail text-muted">{copy.reportsLoadFailed}</p></ConsoleFrame>;
  const totalsByWindow=(days:number)=>totals.filter((row)=>row.days===days);
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   <h1 className="text-title">{copy.allReports}</h1>
   <p>{copy.allReportsNote}</p>
   {totalsError?<p role="alert" className="text-detail text-muted">{copy.reportsTotalsFailed} <Link prefetch={false} href="/admin/reports" className="underline">{copy.reportsTotalsRetry}</Link></p>:<div className="grid gap-4 py-4 md:grid-cols-2">{[7,30].map((days)=><section key={days} aria-label={totalsWindowLabel(days)}><h2 className="text-detail font-semibold">{totalsWindowLabel(days)}</h2>{totalsByWindow(days).length===0?<p className="text-detail text-muted">{copy.reportsTotalsEmpty}</p>:<ul className="mt-2 flex flex-col gap-1 text-detail">{totalsByWindow(days).map((row)=><li key={row.key}>{formatTotalsRow(totalLabel(row.key),row.count)}</li>)}</ul>}</section>)}</div>}
   {result.reports.length===0?<p>{copy.reportsEmpty}</p>:<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.reportedBy,copy.whatIsWrong,copy.reportReasonsCol,copy.mealCol,copy.noteCol,copy.reportTookCol,copy.whenCol,''].map((label,index)=><th key={label||index} scope="col" className="border-b border-hairline py-4 pr-4 font-normal text-muted">{label}</th>)}</tr></thead><tbody>
    {result.reports.map(report=>{
     const reasonList=(report.reasons?.length?report.reasons:[report.reason]).map((value)=>downReasonLabel(value)).join(', ');
     const took=report.analysis_duration_ms===null?null:Math.max(1,Math.round(report.analysis_duration_ms/1000));
     return <tr key={report.id} className="border-b border-hairline align-top">
     <td className="py-4 pr-4">{report.handle?'@'+report.handle:report.user_id}</td>
     <td className="py-4 pr-4">{report.kind==='numbers'?reasonLabel(report.reason):copy.empty}</td>
     <td className="py-4 pr-4">{report.kind==='down'?reasonList:copy.empty}</td>
     <td className="py-4 pr-4">{report.meal_deleted?copy.mealRemoved:(report.meal_caption.trim()||copy.empty)}</td>
     <td className="max-w-[420px] py-4 pr-4 [overflow-wrap:anywhere]">{report.note.trim()||copy.empty}</td>
     <td className="py-4 pr-4">{took===null?copy.empty:formatReportTook(took,report.meal_kind)}</td>
     <td className="py-4 pr-4"><ConsoleTime value={report.created_at} zone={zone}/></td>
     <td className="py-4 pr-4"><Link prefetch={false} className="inline-flex min-h-tap items-center underline" href={`/admin/reports/${report.id}${before?'?back='+encodeURIComponent(before)+(stack.length?'&stack='+encodeURIComponent(JSON.stringify(stack)):''):''}`}>{report.meal_deleted?copy.mealRemoved:copy.openMeal}</Link></td>
    </tr>;})}
   </tbody></table></div>}
   <nav className="flex justify-between py-4" aria-label={copy.pages}>{before?(()=>{const last=stack.at(-1);const rest=stack.slice(0,-1);const prev=last?'/admin/reports?before='+encodeURIComponent(last)+(rest.length?'&stack='+encodeURIComponent(JSON.stringify(rest)):''):'/admin/reports'+(rest.length?'?stack='+encodeURIComponent(JSON.stringify(rest)):'');return <Link prefetch={false} href={prev} className="inline-flex min-h-tap items-center underline">{copy.previous}</Link>;})():<span/>}{result.nextCursor?<Link prefetch={false} href={`/admin/reports?before=${encodeURIComponent(result.nextCursor)}&stack=${encodeURIComponent(JSON.stringify([...stack,before??'']))}`} className="inline-flex min-h-tap items-center underline">{copy.next}</Link>:<span/>}</nav>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}