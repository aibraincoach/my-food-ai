import {isMealVisibility,type MealVisibility} from '../social/visibility';
/** Draft/default precedence never changes the saved selection or invents a default. */
export function captureAudience(staged:MealVisibility|null,profile:MealVisibility|null){return staged??profile;}
export function needsPublicConfirmation(current:MealVisibility,next:MealVisibility){return current!=='everyone'&&next==='everyone';}
/** The confirmed owner response, not the requested value, controls the displayed audience. */
export async function saveMealAudience(postId:string,next:MealVisibility,request:typeof fetch,signal:AbortSignal):Promise<MealVisibility>{
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(postId)||!isMealVisibility(next))throw Error('Invalid audience change');
 const response=await request('/api/posts/'+postId+'/visibility',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({visibility:next}),signal});
 if(!response.ok)throw Error('Audience save failed');
 const value:unknown=await response.json();
 if(!value||typeof value!=='object'||!('id'in value)||value.id!==postId||!('visibility'in value)||!isMealVisibility(value.visibility)||value.visibility!==next)throw Error('Invalid audience receipt');
 return value.visibility;
}

/** Reopening after an uncertain write must inspect the exact authenticated owner row. */
export async function readMealAudience(postId:string,request:typeof fetch,signal:AbortSignal):Promise<MealVisibility>{
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(postId))throw Error('Invalid audience inspection');
 const response=await request('/api/posts/'+postId+'/visibility',{cache:'no-store',signal});
 if(!response.ok)throw Error('Audience inspection failed');
 const value:unknown=await response.json();
 if(!value||typeof value!=='object'||!('id'in value)||value.id!==postId||!('visibility'in value)||!isMealVisibility(value.visibility))throw Error('Invalid audience inspection');
 return value.visibility;
}
