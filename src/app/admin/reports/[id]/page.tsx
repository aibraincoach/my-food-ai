import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminReport} from '@/lib/admin/console';
import {notFound} from 'next/navigation';
import OpenReport from './OpenReport';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {reportedNutrition} from '@/lib/reports/snapshot-display';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone, getTranslations} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../../console-presentation';

const reasonLabel=(reason:string)=>reason==='high'?copy.reportReasonHigh:reason==='low'?copy.reportReasonLow:reason==='wrong_food'?copy.reportReasonWrongFood:reason==='whole_meal'?copy.reportReasonWholeMeal:copy.reportReasonOther;

export default function Report({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{down?:string;numbers?:string}>}){return <Suspense fallback={null}><ReportContent params={params} searchParams={searchParams}/></Suspense>;}
async function ReportContent({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{down?:string;numbers?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const[errors,{user},zone]=await Promise.all([getTranslations('errors'),requireOwner(scope.signal),getTimeZone()]);const{id}=await params;const{down,numbers}=await searchParams;
  let report;let loadError=false;
  try{report=await readAdminReport(id,scope.signal);}catch(error){if(error instanceof Error&&error.message==='Report could not be read.'){loadError=true;}else{throw error;}}
  const shown=[['down',down],['numbers',numbers]].filter(([,count])=>/^\d{2,4}$/.test(count??'')).map(pair=>pair.join('=')).join('&'),backHref='/admin/reports'+(shown?'?'+shown:'');
  if(loadError)return <ConsoleFrame actor={user.email??user.id} section="reports"><Link prefetch={false} href={backHref} className="inline-flex min-h-tap items-center underline">‹ {copy.backToReports}</Link><p role="alert" className="mt-4 text-detail text-muted">{errors('pageFailure')}</p><p className="text-detail text-muted">{errors('tryAgain')}</p></ConsoleFrame>;
  if(!report)notFound();
  const totalKcal=reportedNutrition(report.snapshot).calories;
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   {!report.opened_at && <OpenReport reportId={id}/>}
   <Link prefetch={false} href={backHref} className="inline-flex min-h-tap items-center underline">‹ {copy.backToReports}</Link>
   <section className="mt-4 max-w-xl">
    <h1 className="text-title">{report.meal_caption.trim()||copy.mealCol}</h1>
    {typeof totalKcal==='number'?<p className="tabular-nums">{totalKcal} kcal</p>:null}
    <p className="mt-4">{report.handle?'@'+report.handle:report.user_id}</p>
    <p className="text-muted">{copy.fromReport} · <ConsoleTime value={report.created_at} zone={zone}/></p>
    <p className="mt-4 font-semibold">{reasonLabel(report.reason)}</p>
    <h2 className="mt-4 text-muted">{copy.reporterNote}</h2>
    <p className="mt-1 [overflow-wrap:anywhere]">{report.note.trim()||'—'}</p>
    {report.meal_deleted?<p className="mt-4 text-muted">{copy.mealRemoved}</p>:null}
   </section>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}