/** The How it works sections an auth return may name. Fixed list; never free text. */
export const HOW_IT_WORKS_SECTIONS = ['method', 'trust', 'different', 'start'] as const;
const howItWorksReturn = new RegExp('^/how-it-works(?:#(?:' + HOW_IT_WORKS_SECTIONS.join('|') + '))?$');

/** Auth may return to shared content, How it works, or the fixed first-meal entry, never an arbitrary URL. */
export function sharedReturnTo(value:unknown):string|null {
 if(typeof value!=='string'||value.length>1024||/[\u0000-\u0020\\?]/.test(value))return null;
 if(howItWorksReturn.test(value))return value;
 if(value.includes('#'))return null;
 if(value==='/first-meal'||value==='/discover')return value;
 if(/^\/social\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))return value;
 if(/^\/m\/[2-9A-HJ-NP-Za-km-z]{8}$/.test(value)||/^\/s\/[A-Za-z0-9]{22}$/.test(value))return value;
 const person=value.match(/^\/people\/([^/]+)$/);
 if(!person)return null;
 try{
  const handle=decodeURIComponent(person[1]);
  if(handle.length<1||handle.length>80||handle.trim()!==handle||/[\u0000-\u001f\u007f/\\?#]/.test(handle)||handle==='.'||handle==='..')return null;
  return '/people/'+encodeURIComponent(handle);
 }catch{return null;}
}
export function withSharedReturn(path:string,value:unknown):string {
 const target=sharedReturnTo(value);
 return target?path+(path.includes('?')?'&':'?')+'returnTo='+encodeURIComponent(target):path;
}
/** After Create an account or Sign in, How it works shows a short notice at the section they left from. */
export function withReturnNotice(target:string|null|undefined):string|null {
 if(!target||!howItWorksReturn.test(target))return target??null;
 const [path,hash]=target.split('#');
 return path+'?notice=1'+(hash?'#'+hash:'');
}
