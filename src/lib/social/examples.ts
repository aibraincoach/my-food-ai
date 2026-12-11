export type PhotoCredit={author:string;source_url:string;licence:'CC0 1.0'|'CC BY 4.0'|'CC BY-SA 4.0'|'CC BY 2.0';licence_url:string};
const licenceUrls:Record<PhotoCredit['licence'],string>={'CC0 1.0':'https://creativecommons.org/publicdomain/zero/1.0/','CC BY 4.0':'https://creativecommons.org/licenses/by/4.0/','CC BY-SA 4.0':'https://creativecommons.org/licenses/by-sa/4.0/','CC BY 2.0':'https://creativecommons.org/licenses/by/2.0/'};
export function validPhotoCredit(value:unknown):value is PhotoCredit{
 if(!value||typeof value!=='object')return false;const c=value as PhotoCredit;
 if(typeof c.author!=='string'||!c.author.trim()||c.author.length>200||/[\u0000-\u001f\u007f]/.test(c.author)||typeof c.source_url!=='string'||c.source_url.length>2048||typeof c.licence!=='string'||!Object.hasOwn(licenceUrls,c.licence)||c.licence_url!==licenceUrls[c.licence])return false;
 try{const source=new URL(c.source_url);return source.protocol==='https:'&&source.hostname==='commons.wikimedia.org'&&!source.username&&!source.password&&!source.port&&!source.search&&!source.hash&&source.pathname.startsWith('/wiki/File:')&&source.pathname.length>11;}catch{return false;}
}
