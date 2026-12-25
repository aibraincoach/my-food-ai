// Real Japanese records in the shape the one matcher works on.
import {readFileSync} from 'node:fs';
import {importRows} from '../../scripts/lib/mext-import.mjs';
import {referenceFood,parseReferenceFood} from '../../src/lib/foods/reference.ts';
import {matchFood} from '../../src/lib/fdc/match.ts';
const read=name=>JSON.parse(readFileSync(new URL('./'+name,import.meta.url),'utf8'));
export const japanRows=[...importRows(read('mext-source-sample.json'),{}),read('mext-raw-squid.json'),...read('mext-miso-instant.json')];
/** What the view `all_reference_foods` returns for a Japanese row. */
export const tableRow=row=>({food_table:'japan',record:row.food_number,release:'2023',name:row.name_en,other_names:row.name_ja,food_group:row.food_group,
 nutrients:Object.fromEntries(Object.entries(row.nutrients).filter(([,n])=>n.value!==null).map(([id,n])=>[id,n.value])),
 marks:Object.fromEntries(Object.entries(row.nutrients).filter(([,n])=>n.value===null).map(([id,n])=>[id,/tr/i.test(n.marker??'')?'trace':'not_measured'])),portions:[]});
export const japanFood=(number,changes={})=>referenceFood(parseReferenceFood({...tableRow(japanRows.find(row=>row.food_number===number)),...changes}));
/** Whether the matcher would offer this record for the name at all. */
export async function offered(name,food,caption='',portionText){
 let seen=[];await matchFood(name,caption,{search:async()=>[food],choose:async(_n,_c,foods)=>{seen=foods;return{id:null,query:null,reason:'only asking'};}},undefined,{portionText},{maxSearches:1});
 return seen.length===1;
}
