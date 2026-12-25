import {SITE_URL} from '@/lib/brand';

/** What a sign-in page address may say went wrong. Each is the name of a sentence in `auth`; the address never carries text. */
export const AUTH_ERRORS=['checkFailure','unreachable','credentialsMismatch','confirmEmail','tooManyAttempts','signinFailure',
 'validEmail','weakPassword','signupFailure','confirmOrSignIn',
 'enterEmail','openAppForEmail','resetFailure','invalidReset','passwordLength','passwordFailure','handleLength','takenHandle','handleFailure'] as const;
export type AuthError=typeof AUTH_ERRORS[number];

/** Anything else in the address, such as a made-up sentence, is not an error of ours. */
export function authError(value:unknown):AuthError|undefined{return AUTH_ERRORS.find(name=>name===value);}
export function withAuthError(path:string,error:AuthError):string{return `${path}${path.includes('?')?'&':'?'}error=${error}`;}
export function authErrorText(t:(key:AuthError,values:{site:string})=>string,error:AuthError):string{return t(error,{site:SITE_URL});}
