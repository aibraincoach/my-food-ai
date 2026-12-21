import {abortSignals} from '@/lib/cancellation';
import {requireOwner} from '@/lib/admin/owner';
import {readAdminReports} from '@/lib/admin/content';
import {adminReportThumbnail} from '@/lib/admin/report-thumbnail';
import {consoleCopy as copy} from '@/lib/admin/console-copy';
import {Suspense} from 'react';
import Link from 'next/link';
import {connection} from 'next/server';
import {getTimeZone, getTranslations} from 'next-intl/server';
import {ConsoleFrame,ConsoleTime} from '../console-presentation';

const reasonLabel=(reason:string)=>reason==='high'?copy.reportReasonHigh:reason==='low'?copy.reportReasonLow:reason==='wrong_food'?copy.reportReasonWrongFood:reason==='whole_meal'?copy.reportReasonWholeMeal:copy.reportReasonOther;

export default function Reports({searchParams}:{searchParams:Promise<{before?:string;stack?:string}>}){return <Suspense fallback={null}><ReportsContent searchParams={searchParams}/></Suspense>;}
function parseStack(raw:string|undefined):string[]{if(!raw)return [];try{const v=JSON.parse(raw);return Array.isArray(v)&&v.every(x=>typeof x==='string')?v:[];}catch{return [];}}
async function ReportsContent({searchParams}:{searchParams:Promise<{before?:string;stack?:string}>}){
 await connection();const scope=abortSignals.scope([],8000);
 try{
  const[errors,{user},zone]=await Promise.all([getTranslations('errors'),requireOwner(scope.signal),getTimeZone()]);
  const params=await searchParams;const before=params.before??null;const stack=parseStack(params.stack);
  type ReportRow={id:string;post_id:string;user_id:string;handle:string|null;kind:string;reason:string;note:string;created_at:string;opened_at:string|null;meal_caption:string;meal_deleted:boolean;meal_owner_id:string|null;meal_photo_id:string|null};
  let result:{reports:ReportRow[];nextCursor:string|null};let loadError=false;
  try{result=(await readAdminReports(null,before,false,scope.signal)) as unknown as {reports:ReportRow[];nextCursor:string|null};}
  catch(error){if(error instanceof Error&&error.message==='Reports could not be read.'){loadError=true;result={reports:[],nextCursor:null};}else{throw error;}}
  if(loadError)return <ConsoleFrame actor={user.email??user.id} section="reports"><h1 className="text-title">{copy.allReports}</h1><p role="alert" className="text-detail text-muted">{errors('pageFailure')}</p><p className="text-detail text-muted">{errors('tryAgain')}</p></ConsoleFrame>;
  return <ConsoleFrame actor={user.email??user.id} section="reports">
   <h1 className="text-title">{copy.allReports}</h1>
   <p>{copy.allReportsNote}</p>
   {result.reports.length===0?<p>{copy.empty}</p>:<div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{[copy.photoCol,copy.reportedBy,copy.whatIsWrong,copy.mealCol,copy.noteCol,copy.whenCol,''].map((label,index)=><th key={label||index} scope="col" className="border-b border-hairline py-4 pr-4 font-normal text-muted">{label}</th>)}</tr></thead><tbody>
    {result.reports.map(report=><tr key={report.id} className="border-b border-hairline align-top">
     <td className="py-4 pr-4">{report.meal_photo_id&&report.meal_owner_id&&!report.meal_deleted?<img src={adminReportThumbnail(report.meal_owner_id,report.post_id,report.meal_photo_id)} alt="" width={44} height={44} className="size-11 rounded-[8px] object-cover"/>:<span className="text-muted">—</span>}</td>
     <td className="py-4 pr-4">{report.handle?'@'+report.handle:report.user_id}</td>
     <td className="py-4 pr-4">{reasonLabel(report.reason)}</td>
     <td className="py-4 pr-4">{report.meal_deleted?copy.mealRemoved:(report.meal_caption.trim()||'—')}</td>
     <td className="max-w-[420px] py-4 pr-4 [overflow-wrap:anywhere]">{report.note.trim()||'—'}</td>
     <td className="py-4 pr-4"><ConsoleTime value={report.created_at} zone={zone}/></td>
     <td className="py-4 pr-4"><Link prefetch={false} className="inline-flex min-h-tap items-center underline" href={`/admin/reports/${report.id}${before?'?back='+encodeURIComponent(before)+(stack.length?'&stack='+encodeURIComponent(JSON.stringify(stack)):''):''}`}>{report.meal_deleted?copy.mealRemoved:copy.openMeal}</Link></td>
    </tr>)}
   </tbody></table></div>}
   <nav className="flex justify-between py-4" aria-label={copy.pages}>{before?(()=>{const last=stack.at(-1);const rest=stack.slice(0,-1);const prev=last?'/admin/reports?before='+encodeURIComponent(last)+(rest.length?'&stack='+encodeURIComponent(JSON.stringify(rest)):''):'/admin/reports'+(rest.length?'?stack='+encodeURIComponent(JSON.stringify(rest)):'');return <Link prefetch={false} href={prev} className="inline-flex min-h-tap items-center underline">{copy.previous}</Link>;})():<span/>}{result.nextCursor?<Link prefetch={false} href={`/admin/reports?before=${encodeURIComponent(result.nextCursor)}&stack=${encodeURIComponent(JSON.stringify([...stack,before??'']))}`} className="inline-flex min-h-tap items-center underline">{copy.next}</Link>:<span/>}</nav>
  </ConsoleFrame>;
 }finally{scope.abort();scope.dispose();}
}