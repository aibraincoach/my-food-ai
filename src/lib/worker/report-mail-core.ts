import {ioError} from './io-error';
import {reportMail,deliverReport,type ConfigResult,type SmtpTransport} from '../reports/mail';

export type ReportMailClaim={id:string;postId:string;token:string;reports:unknown};
export type BeginReportMail={p_outbox_id:string;p_job_id:string;p_configured:boolean};
export type FinishReportMail={p_outbox_id:string;p_token:string;p_outcome:'accepted'|'definitely_not_accepted'|'delivery_unknown'};
type Result<T>={data:T|null;error:unknown;status?:number};
/** Structural RPC boundary: production Supabase and the local SQL adapter call the same functions. */
export interface ReportMailAdmin {
 rpc(name:'begin_meal_report_mail',args:BeginReportMail):PromiseLike<Result<ReportMailClaim>>;
 rpc(name:'finish_meal_report_mail',args:FinishReportMail):PromiseLike<Result<boolean>>;
}
export type ReportMailJob={id:string;post_id:string|null;payload:Readonly<Record<string,unknown>>};

/** No environment, SMTP, dispatcher, photo or provider imports in this graph. */
export function createReportMailJob(configuration:()=>ConfigResult,transport:SmtpTransport,origin:string) {
 return async(admin:ReportMailAdmin,job:ReportMailJob):Promise<void>=>{
 if(job.post_id!==null||typeof job.payload?.outboxId!=='string')throw new Error('Invalid report mail job');
 const config=configuration();
 const {data,error,status}=await admin.rpc('begin_meal_report_mail',{p_outbox_id:job.payload.outboxId,p_job_id:job.id,p_configured:config.state==='configured'});
 if(error)throw ioError('Report mail claim failed',error,status);if(!data)return;
 let outcome:'accepted'|'definitely_not_accepted'|'delivery_unknown'='definitely_not_accepted';
 try{
  const mail=reportMail(data.id,data.postId,data.reports,origin);
  const result=await deliverReport(config,mail,transport);
  // Config was fenced before claim. A changing/missing config is nonacceptance.
  outcome=result==='not_configured'?'definitely_not_accepted':result;
 }catch{/* DTO/config validation before any transport handoff. */}
 const {data:finished,error:finishError,status:finishStatus}=await admin.rpc('finish_meal_report_mail',{p_outbox_id:data.id,p_token:data.token,p_outcome:outcome});
 if(finishError||finished!==true)throw ioError('Report mail completion not acknowledged',finishError,finishStatus);
 };
}
