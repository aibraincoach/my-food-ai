import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminReports} from '@/lib/admin/content';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {notFound} from 'next/navigation';
import {ConsoleFrame,ConsoleTime} from '../console-presentation';

const reasonLabel=(reason:string)=>reason==='high'?copy.reportReasonHigh:reason==='low'?copy.reportReasonLow:reason==='wrong_food'?copy.reportReasonWrongFood:reason==='whole_meal'?copy.reportReasonWholeMeal:copy.reportReasonOther;

export default function Reports({searchParams}:{searchParams:Promise<{before?:string}>}){return <Suspense fallback={null}><ReportsContent searchParams={searchParams}/></Suspense>;}
async function ReportsContent({searchParams}:{searchParams:Promise<{before?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const{user}=await requireOwner(scope.signal);const zone=await getTimeZone();
  const before=(await searchParams).before??null;
  type ReportRow={id:string;post_id:string;user_id:string;handle:string|null;kind:string;reason:string;note:string;created_at:string;opened_at:string|null;meal_caption:string;meal_deleted:boolean};
  let result:{reports:ReportRow[];nextCursor:string|null};try{result=(await readAdminReports(null,before,false,scope.signal)) as unknown as {reports:ReportRow[];nextCursor:string|null};}catch{notFound();}
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   <h1 className="text-title">{copy.allReports}</h1>
   <p>{copy.allReportsNote}</p>
   {result.reports.length===0?<p>{copy.empty}</p>:<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.reportedBy,copy.whatIsWrong,copy.mealCol,copy.noteCol,copy.whenCol,''].map((label,index)=><th key={label||index} scope="col" className="border-b border-hairline py-4 pr-4 font-normal text-muted">{label}</th>)}</tr></thead><tbody>
    {result.reports.map(report=><tr key={report.id} className="border-b border-hairline align-top">
     <td className="py-4 pr-4">{report.handle?'@'+report.handle:report.user_id}</td>
     <td className="py-4 pr-4">{reasonLabel(report.reason)}</td>
     <td className="py-4 pr-4">{report.meal_deleted?copy.mealRemoved:(report.meal_caption.trim()||'—')}</td>
     <td className="max-w-[420px] py-4 pr-4 [overflow-wrap:anywhere]">{report.note.trim()||'—'}</td>
     <td className="py-4 pr-4"><ConsoleTime value={report.created_at} zone={zone}/></td>
     <td className="py-4 pr-4">{report.meal_deleted?<span className="text-muted">{copy.mealRemoved}</span>:<Link prefetch={false} className="inline-flex min-h-tap items-center underline" href={`/admin/reports/${report.id}${before?'?back='+encodeURIComponent(before):''}`}>{copy.openMeal}</Link>}</td>
    </tr>)}
   </tbody></table></div>}
   <nav className="flex justify-between py-4" aria-label={copy.pages}>{before?<Link prefetch={false} href="/admin/reports" className="inline-flex min-h-tap items-center underline">{copy.previous}</Link>:<span/>}{result.nextCursor?<Link prefetch={false} href={`/admin/reports?before=${encodeURIComponent(result.nextCursor)}`} className="inline-flex min-h-tap items-center underline">{copy.next}</Link>:<span/>}</nav>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}
