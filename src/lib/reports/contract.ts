export const numberReasons = ['high','low','wrong_food','other'] as const;
export const downReasons = ['too_slow','wrong_food','wrong_numbers','confusing','other','none'] as const;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type MealReport = {requestId:string;modelCommentId:string|null;fingerprint:string;kind:'numbers'|'down';targetItemId:string|null;reason:string;note:string};
export function parseMealReport(value:unknown):MealReport|null {
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!['requestId','modelCommentId','fingerprint','kind','targetItemId','reason','note'].includes(k)))return null;
 if(typeof v.requestId!=='string'||!uuid.test(v.requestId)||typeof v.fingerprint!=='string'||!/^[a-f0-9]{32}$/.test(v.fingerprint))return null;
 if(typeof v.note!=='string'||Array.from(v.note).length>280||typeof v.reason!=='string')return null;
 const comment=v.modelCommentId;
 if(v.kind==='down'){
  if(typeof comment!=='string'||!uuid.test(comment))return null;
  if(v.targetItemId===null&&(downReasons as readonly string[]).includes(v.reason))return v as MealReport;
  return null;
 }
 if(comment!==null&&(typeof comment!=='string'||!uuid.test(comment)))return null;
 if(v.kind==='numbers'&&(v.targetItemId===null||typeof v.targetItemId==='string'&&uuid.test(v.targetItemId))&&(numberReasons as readonly string[]).includes(v.reason))return v as MealReport;
 return null;
}
export type DeliveryOutcome='accepted'|'definitely_not_accepted'|'delivery_unknown';
export function deliveryAfterFailure(dataHandedOff:boolean):DeliveryOutcome {
 return dataHandedOff?'delivery_unknown':'definitely_not_accepted';
}
// SMTP acceptance is not inbox delivery. Unknown outcomes are terminal; only a
// positive nonacceptance permits a retry of the same logical notification.
export function retryDelivery(outcome:DeliveryOutcome,attempts:number):boolean {
 return outcome==='definitely_not_accepted'&&Number.isInteger(attempts)&&attempts>=1&&attempts<3;
}
export function reportReasonKey(value:unknown) {
 const reason=[...numberReasons,...downReasons].find(reason=>reason===value)??'other';
 return `reportReason_${reason}` as const;
}
