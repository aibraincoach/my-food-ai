import brand from '../brand.json';
import {deliveryAfterFailure,type DeliveryOutcome} from './contract';
export const REPORT_MAIL_FIELDS = ['REPORT_MAIL_SMTP_HOST','REPORT_MAIL_SMTP_PORT','REPORT_MAIL_SMTP_SECURE','REPORT_MAIL_SMTP_USER','REPORT_MAIL_SMTP_PASSWORD','REPORT_MAIL_FROM','RT_REPORT_EMAIL'] as const;
export type MailConfig={host:string;port:number;secure:boolean;user:string;password:string;from:string;to:string};
export type ConfigResult={state:'not_configured'}|{state:'configured';config:MailConfig};
export function reportMailConfig(source:Readonly<Record<string,string|undefined>>,sameAuthSenderVerified=false):ConfigResult {
 // Only these seven selected field names are consumed. Deployment/auth custodian
 // must verify same-sender mapping; presence alone is never that verification.
 if(!sameAuthSenderVerified)return {state:'not_configured'};
 const [host,port,secure,user,password,from,to]=REPORT_MAIL_FIELDS.map(k=>source[k]);
 const mailbox=/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
 if(!host||!/^[a-z0-9.-]+$/i.test(host)||!port||!/^\d{1,5}$/.test(port)||+port<1||+port>65535||!['true','false'].includes(secure??'')||!user||!password||/[\r\n\0]/.test(user+password)||!from||!mailbox.test(from)||!to||!mailbox.test(to))return {state:'not_configured'};
 return {state:'configured',config:{host,port:+port,secure:secure==='true',user,password,from,to}};
}
export type ReportMail={subject:string;text:string;messageId:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MESSAGE_ID_DOMAIN=new URL(brand.siteUrl).hostname;
const safe=(value:unknown,max:number)=>typeof value==='string'?Array.from(value.slice(0,max*2)).slice(0,max).join('').replace(/[\x00-\x1f\x7f]/g,' ').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[address removed]'):'';
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>=0?String(value):'unknown';
export function reportMail(outboxId:string,postId:string,reports:unknown,origin:string):ReportMail {
 if(!uuid.test(outboxId)||!uuid.test(postId)||!Array.isArray(reports)||!reports.length)throw new Error('Invalid report mail');
 const base=new URL(origin);if(base.origin!==origin||base.protocol!=='https:'||base.username||base.password)throw new Error('Invalid admin origin');
 const text:string[]=[];
 // No person IDs, media URLs, user email, raw DTO, source references or model text.
 for(const value of reports.slice(0,8)){
  if(!value||typeof value!=='object')continue;const r=value as Record<string,unknown>;
  const snapshot=r.snapshot&&typeof r.snapshot==='object'?r.snapshot as Record<string,unknown>:{};
  const total=snapshot.total&&typeof snapshot.total==='object'?snapshot.total as Record<string,unknown>:{};
  text.push(`Meal total: kcal ${number(total.calories)}, protein ${number(total.protein_g)}g, carbs ${number(total.carbs_g)}g, fat ${number(total.fat_g)}g (unknown food values excluded; see admin snapshot)`);
  const reasons=Array.isArray(r.reasons)&&r.reasons.length?r.reasons:typeof r.reason==='string'&&r.reason?[r.reason]:[];
  const reasonLine=reasons.map((value)=>safe(value,20)).filter(Boolean).join(', ')||'unknown';
  text.push(`${safe(r.kind,12)}: ${reasonLine}`,safe(r.note,280));
  const items=Array.isArray(snapshot.items)?snapshot.items:[];
  const target=items.find(item=>item&&typeof item==='object'&&(item as Record<string,unknown>).id===r.target_item_id);
  text.push(r.target_item_id?`Target food: ${safe(target&&typeof target==='object'?(target as Record<string,unknown>).name:undefined,80)}`:'Target: meal total');
  for(const item of items.slice(0,12)){
   if(!item||typeof item!=='object')continue;const i=item as Record<string,unknown>;
   text.push(`${safe(i.name,80)} (${safe(i.portion,60)}): kcal ${number(i.calories)}, protein ${number(i.protein_g)}g, carbs ${number(i.carbs_g)}g, fat ${number(i.fat_g)}g`);
  }
  if(typeof snapshot.analysis_duration_ms==='number'&&Number.isFinite(snapshot.analysis_duration_ms)&&snapshot.analysis_duration_ms>=0)text.push(`Analysis duration: ${snapshot.analysis_duration_ms}ms`);
 }
 const link=new URL(`/admin/meal-reports?post=${postId}`,base).href;
 const first=reports[0]&&typeof reports[0]==='object'?reports[0] as Record<string,unknown>:{};
 const subject=`${first.kind==='down'?'Thumbs down':'Numbers report'}: ${safe(first.reason,20)}`;
 return {subject,text:text.join('\n').slice(0,12000-link.length-1)+'\n'+link,messageId:`<meal-report-${outboxId}@${MESSAGE_ID_DOMAIN}>`};
}
export type SmtpTransport=(config:MailConfig,mail:ReportMail,markHandoff:()=>void)=>Promise<DeliveryOutcome>;
export async function deliverReport(config:ConfigResult,mail:ReportMail,transport:SmtpTransport):Promise<DeliveryOutcome|'not_configured'> {
 if(config.state==='not_configured')return 'not_configured';
 let handedOff=false;
 try{return await transport(config.config,mail,()=>{handedOff=true;});}
 catch{return deliveryAfterFailure(handedOff);}
}
