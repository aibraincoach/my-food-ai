import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminReport} from '@/lib/admin/console';
import {notFound} from 'next/navigation';
import OpenReport from './OpenReport';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {reportedMacroLine,reportedNutrition} from '@/lib/reports/snapshot-display';
import {adminReportThumbnail} from '@/lib/admin/report-thumbnail';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone, getTranslations} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../../console-presentation';

const reasonLabel=(reason:string)=>reason==='high'?copy.reportReasonHigh:reason==='low'?copy.reportReasonLow:reason==='wrong_food'?copy.reportReasonWrongFood:reason==='whole_meal'?copy.reportReasonWholeMeal:copy.reportReasonOther;

export default function Report({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{back?:string;stack?:string}>}){return <Suspense fallback={null}><ReportContent params={params} searchParams={searchParams}/></Suspense>;}
async function ReportContent({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{back?:string;stack?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const[errors,{user},zone]=await Promise.all([getTranslations('errors'),requireOwner(scope.signal),getTimeZone()]);const{id}=await params;const{back,stack}=await searchParams;
  let report;let loadError=false;
  try{report=await readAdminReport(id,scope.signal);}catch(error){if(error instanceof Error&&error.message==='Report could not be read.'){loadError=true;}else{throw error;}}
  const backHref='/admin/reports'+(back?'?before='+encodeURIComponent(back)+(stack?'&stack='+encodeURIComponent(stack):''):'');
  if(loadError)return <ConsoleFrame actor={user.email??user.id} section="reports"><Link prefetch={false} href={backHref} className="inline-flex min-h-tap items-center underline">‹ {copy.backToReports}</Link><p role="alert" className="mt-4 text-detail text-muted">{errors('pageFailure')}</p><p className="text-detail text-muted">{errors('tryAgain')}</p></ConsoleFrame>;
  if(!report)notFound();
  const nutrition=reportedNutrition(report.snapshot,report.target_item_id);
  const foodLabel=nutrition.foodLabel==='whole_meal'?copy.wholeMealReport:nutrition.foodLabel;
  const macroLine=reportedMacroLine(nutrition);
  const thumb=report.meal_photo_id&&report.meal_owner_id&&!report.meal_deleted?adminReportThumbnail(report.meal_owner_id,report.post_id,report.meal_photo_id):null;
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   {!report.opened_at && <OpenReport reportId={id}/>}
   <Link prefetch={false} href={backHref} className="inline-flex min-h-tap items-center underline">‹ {copy.backToReports}</Link>
   <div className="desktop:grid desktop:grid-cols-[minmax(0,1fr)_360px] desktop:gap-8">
    <section className="min-w-0">
     {thumb?<img src={thumb} alt="" width={320} height={320} className="mb-4 max-h-80 w-auto max-w-full rounded-card object-contain"/>:null}
     <h1 className="text-title">{report.meal_caption.trim()||copy.mealCol}</h1>
     <p className="text-muted">{report.meal_deleted?copy.mealRemoved:<Link prefetch={false} href={`/admin/posts/${report.post_id}`} className="underline">{copy.openMeal}</Link>}</p>
    </section>
    <section>
     <p>{report.handle?'@'+report.handle:report.user_id}</p>
     <p className="text-muted">{copy.fromReport} · <ConsoleTime value={report.created_at} zone={zone}/></p>
     <p className="mt-4 font-semibold">{reasonLabel(report.reason)}</p>
     <h2 className="mt-4 text-muted">{copy.reportedFood}</h2>
     <p className="mt-1">{foodLabel}{macroLine?<span className="mt-1 block tabular-nums text-muted">{macroLine}</span>:null}</p>
     <h2 className="mt-4 text-muted">{copy.reporterNote}</h2>
     <p className="mt-1 [overflow-wrap:anywhere]">{report.note.trim()||'—'}</p>
    </section>
   </div>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}