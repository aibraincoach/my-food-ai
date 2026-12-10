// Admission stays in the browser so Supabase receives the visitor's IP and
// enforces its anonymous sign-in limit alongside the required captcha token.
type Identity={id:string;is_anonymous?:boolean};
type AuthFailure={status?:number;code?:string};
export type StartAuth={
 getSession:()=>Promise<{data:{session:{user:{id:string}}|null};error:AuthFailure|null}>;
 getUser:()=>Promise<{data:{user:Identity|null};error:AuthFailure|null}>;
 signInAnonymously:(input:{options:{captchaToken:string}})=>Promise<{data:{user:Identity|null;session:{user:{id:string}}|null};error:AuthFailure|null}>;
};
export class AnonymousStartFailure extends Error{
 constructor(readonly key:'checkFailure'|'tooManyRequests'|'guestStartFailure'){super(key);}
}
export async function startAnonymousMeal(auth:StartAuth,captchaToken:string,configured:boolean):Promise<'/first-meal'|'/?view=mine'|'/'> {
 const existing=await auth.getSession();
 if(existing.error)throw new AnonymousStartFailure('guestStartFailure');
 if(existing.data.session){
  const verified=await auth.getUser();
  if(verified.error||!verified.data.user||verified.data.user.id!==existing.data.session.user.id)throw new AnonymousStartFailure('guestStartFailure');
  return verified.data.user.is_anonymous===true?'/?view=mine':'/';
 }
 if(!configured||!captchaToken.trim())throw new AnonymousStartFailure('checkFailure');
 const issued=await auth.signInAnonymously({options:{captchaToken:captchaToken.trim()}});
 if(issued.error)throw new AnonymousStartFailure(issued.error.status===429?'tooManyRequests':issued.error.code==='captcha_failed'?'checkFailure':'guestStartFailure');
 if(!issued.data.user||!issued.data.session||issued.data.user.id!==issued.data.session.user.id)throw new AnonymousStartFailure('guestStartFailure');
 const verified=await auth.getUser();
 if(verified.error||!verified.data.user||verified.data.user.id!==issued.data.user.id||verified.data.user.is_anonymous!==true)throw new AnonymousStartFailure('guestStartFailure');
 return '/first-meal';
}
