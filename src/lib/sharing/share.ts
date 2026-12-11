import {validAttributionSearch} from './attribution';
import {APP_NAME,publicAppUrl} from '@/lib/brand';
export function mealShareTitle(caption:string,names:string[]){return caption.trim()||names.map(name=>name.trim()).filter(Boolean).join(', ')||APP_NAME;}
export type ShareTarget='messages'|'whatsapp'|'copy'|'x'|'facebook'|'line';
export function mealShareUrl(code:string){if(!/^[2-9A-HJ-NP-Za-km-z]{8}$/.test(code))throw new Error('Invalid meal');return publicAppUrl('/m/'+code);}
export function privateMealShareUrl(secret:string){if(!/^[A-Za-z0-9]{22}$/.test(secret))throw new Error('Invalid meal link');return publicAppUrl('/s/'+secret);}
export function shareTargets(locale:string,privateLink:boolean):ShareTarget[]{const order:ShareTarget[]=locale==='ja'?['line','x','messages','whatsapp','copy']:['messages','whatsapp','copy','x','facebook','line'];return privateLink?order.filter(target=>target!=='x'&&target!=='facebook'):order;}
export function shareTargetUrl(target:Exclude<ShareTarget,'copy'>,url:string,title:string,privateLink:boolean,ios=false){
 const parsed=new URL(url);if(parsed.origin!==new URL(publicAppUrl('/')).origin||!validAttributionSearch(parsed)||parsed.hash||!/^\/(?:m\/[2-9A-HJ-NP-Za-km-z]{8}|s\/[A-Za-z0-9]{22})$/.test(parsed.pathname))throw new Error('Invalid share address');
 if(privateLink!==parsed.pathname.startsWith('/s/'))throw new Error('Invalid share channel');
 if(privateLink&&(target==='x'||target==='facebook'))throw new Error('Private links cannot use public channels');
 const text=title.replaceAll(url,'').trim(),message=[text,url].filter(Boolean).join('\n');
 if(target==='messages')return 'sms:'+(ios?'&':'?')+'body='+encodeURIComponent(message);
 if(target==='whatsapp')return 'https://wa.me/?'+new URLSearchParams({text:message});
 if(target==='line')return 'https://social-plugins.line.me/lineit/share?'+new URLSearchParams({url,text});
 if(target==='x')return 'https://twitter.com/intent/tweet?'+new URLSearchParams({url,text});
 if(target==='facebook')return 'https://www.facebook.com/sharer/sharer.php?'+new URLSearchParams({u:url});
 throw new Error('Invalid share target');
}
export async function nativeMealShare(url:string,title:string,file:File|null,platform:Pick<Navigator,'share'|'clipboard'>&Partial<Pick<Navigator,'canShare'>>=navigator):Promise<'shared'|'copied'|'cancelled'>{
 if(typeof platform.share==='function'){
  let files:File[]|undefined;try{if(file&&typeof platform.canShare==='function'&&platform.canShare({files:[file]}))files=[file];}catch{/* File sharing unsupported: use the stated link-only payload. */}
  try{await platform.share({title,url,...(files?{files}:{})});return 'shared';}
  catch(error){if(error&&typeof error==='object'&&'name'in error&&error.name==='AbortError')return 'cancelled';throw error;}
 }
 await platform.clipboard.writeText(url);return 'copied';
}

/** Both operations begin in the tap gesture. A failed copy must not prevent
 * opening Messages, and a failed open must not leave a rejected copy unhandled. */
export async function copyLinkAndOpenMessages(url:string,title:string,privateLink:boolean,ios:boolean,clipboard:Pick<Clipboard,'writeText'>,open:(address:string)=>void){
 const address=shareTargetUrl('messages',url,title,privateLink,ios);let copyError:unknown,openError:unknown;
 const copied=(async()=>{try{await clipboard.writeText(url);}catch(error){copyError=error;}})();
 try{open(address);}catch(error){openError=error;}
 await copied;if(copyError)throw copyError;if(openError)throw openError;return 'copied' as const;
}
