import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const brand=JSON.parse(fs.readFileSync(path.join(root,'src/lib/brand.json'),'utf8'));
for(const name of ['confirmation.html','recovery.html','subjects.json']){
 const source=path.join(root,'supabase/templates/source',name),target=path.join(root,'supabase/templates',name);
 const expected=fs.readFileSync(source,'utf8').replaceAll('__APP_NAME__',brand.name);
 if(process.argv.includes('--check')){if(fs.readFileSync(target,'utf8')!==expected)throw Error('Auth branding drift: '+name);}
 else fs.writeFileSync(target,expected);
}
