import {readFileSync,lstatSync,mkdirSync,writeFileSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {summarizePages,type Plan} from './service';
const[output,...folders]=process.argv.slice(2);
function read(file:string){
 const stat=lstatSync(file);
 if(!stat.isFile()||stat.isSymbolicLink()||(stat.mode&0o777)!==0o600||stat.uid!==process.getuid?.()||stat.size>8*1024*1024)throw Error('PRIVATE_RECEIPT_REQUIRED');
 return JSON.parse(readFileSync(file,'utf8'));
}
try{
 if(!output||!isAbsolute(output)||!folders.length||folders.some(f=>!isAbsolute(f)))throw Error('ABSOLUTE_RECEIPT_PATHS_REQUIRED');
 const pages=folders.map(folder=>({plan:read(join(folder,'plan.private.json'))as Plan,result:read(join(folder,'RESULT.json'))}));
 const report=summarizePages(pages);
 if(!report.complete)throw Error('INCOMPLETE_PAGE_CHAIN');
 mkdirSync(output,{mode:0o700});
 writeFileSync(join(output,'RESULT.json'),JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify(report));
}catch{console.error('DRINK_RECOMPUTE_REPORT_FAILED: inspect private page chain; no database operation performed.');process.exitCode=1;}
