// Items that stay listed but count nothing: a shared pot's broth and sauce, and meat still raw beside the same meat
// cooked (#1818). One reader for the first analysis, corrections and rematches.
import {COOKED} from '../fdc/prepared-reference.ts';
import {nameKinds} from '../fdc/record-kind.ts';
import {excludeSharedItem,sharedPotKind,type PotContext,type UncountedKind} from './hot-pot.ts';
const RAW=/\b(?:raw|uncooked)\b/i;
// Eaten raw on purpose.
const RAW_DISH=/\b(?:sashimi|tartare?|carpaccio|poke|ceviche|yukhoe|yukke|salad)\b/i;
const CUT=/\b(?:slabs?|slices?|sliced|pieces?|strips?|thin|thinly|pan|char|deep|stir|flame|oven|air)\b/gi;
const bare=(name:string)=>name.toLowerCase().replace(new RegExp(COOKED.source,'gi'),' ').replace(new RegExp(RAW.source,'gi'),' ').replace(CUT,' ').match(/[\p{L}\d]+/gu)?.join(' ')??'';
// Raw cabbage or a raw egg says nothing about the meat; "it" and "some" do.
const MEAT_SAID=/\b(?:it|them|some|ones?|meat|beef|steak|pork|chicken|lamb|mutton|duck|turkey|veal|venison|slab|slices?)\b/i,MEAT_SAID_JA=/肉|牛|豚|鶏|鴨|羊|ラム|カルビ|ハラミ|ロース|生で/;
/** The last thing the person said about eating the meat raw decides. */
function rawWasEaten(context:PotContext):boolean{
 let eaten=false;
 for(const text of [context.caption,...(context.corrections??[])]){
  for(const said of text.normalize('NFKC').split(/[.!?。！？\n]+/)){
  if(!MEAT_SAID.test(said)&&!MEAT_SAID_JA.test(said)||/\braw (?!meat|beef|steak|pork|chicken|lamb|mutton|duck|turkey|veal|venison|slab|slices?|ones?|too|as\b)\w+/i.test(said))continue;
  if(/\b(?:not|never|didn'?t|haven'?t|don'?t|didn’t|haven’t|don’t)\b[^.!?]{0,40}\braw\b/i.test(said)||/生[^。]{0,15}(?:食べ|食べて)(?:なかった|ない|いない|いません|ません)/.test(said))eaten=false;
  else if(/\b(?:ate|eaten|had)\b[^.!?]{0,40}\braw\b/i.test(said)||/生[^。]{0,15}食べ(?:た|ました)/.test(said))eaten=true;
  }
 }
 return eaten;
}
function rawBesideCooked(name:string,context:PotContext):boolean{
 if(!RAW.test(name)||COOKED.test(name)||RAW_DISH.test(name)||!nameKinds(name).has('meat'))return false;
 const food=bare(name);
 return context.names.some(other=>COOKED.test(other)&&!RAW.test(other)&&bare(other)===food)&&!rawWasEaten(context);
}
export function uncountedKind(name:string,context:PotContext):UncountedKind|null{
 if(excludeSharedItem(name,context))return sharedPotKind(name);
 return rawBesideCooked(name,context)?'raw':null;
}
