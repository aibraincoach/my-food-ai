import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminReport} from '@/lib/admin/console';
import OpenReport from './OpenReport';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../../console-presentation';

const reasonLabel=(reason:string)=>reason==='high'?copy.reportReasonHigh:reason==='low'?copy.reportReasonLow:reason==='wrong_food'?copy.reportReasonWrongFood:reason==='whole_meal'?copy.reportReasonWholeMeal:copy.reportReasonOther;

export default function Report({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{back?:string;stack?:string}>}){return <Suspense fallback={null}><ReportContent params={params} searchParams={searchParams}/></Suspense>;}
async function ReportContent({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{back?:string;stack?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const{user}=await requireOwner(scope.signal);const zone=await getTimeZone();const{id}=await params;const{back,stack}=await searchParams;
  const report=await readAdminReport(id,scope.signal);
  const snapshot=report.snapshot as {total?:{calories?:number|null}}|null;
  const calories=snapshot?.total?.calories;
  const backHref='/admin/reports'+(back?'?before='+encodeURIComponent(back)+(stack?'&stack='+encodeURIComponent(stack):''):'');
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   <OpenReport reportId={id}/>
   <Link prefetch={false} href={backHref} className="inline-flex min-h-tap items-center underline">‹ {copy.backToReports}</Link>
   <div className="desktop:grid desktop:grid-cols-[minmax(0,1fr)_360px] desktop:gap-8">
    <section className="min-w-0">
     <h1 className="text-title">{report.meal_caption.trim()||copy.mealCol}</h1>
     <p className="text-muted">{report.meal_deleted?copy.mealRemoved:<Link prefetch={false} href={`/admin/posts/${report.post_id}`} className="underline">{copy.openMeal}</Link>}</p>
     {typeof calories==='number'&&<p className="mt-2 text-sheet-title tabular-nums">{calories} kcal</p>}
     {report.meal_deleted&&<p className="mt-2">{copy.mealRemoved}</p>}
    </section>
    <section>
     <p>{report.handle?'@'+report.handle:report.user_id}</p>
     <p className="text-muted">{copy.fromReport} · <ConsoleTime value={report.created_at} zone={zone}/></p>
     <p className="mt-4 font-semibold">{reasonLabel(report.reason)}</p>
     <h2 className="mt-4 text-muted">{copy.reporterNote}</h2>
     <p className="mt-1 [overflow-wrap:anywhere]">{report.note.trim()||'—'}</p>
    </section>
   </div>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}
