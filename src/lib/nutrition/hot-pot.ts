// One deterministic shared-pot/portion rule. Names and visible portions survive;
// only consumed nutrients are zeroed, with recoverable provenance in source_ref.
const POT=/\b(?:hot[- ]pot|shabu(?:[- ]shabu)?|sukiyaki|steamboat)\b/i;
const SAUCE=/\b(?:dipping sauce|shabu sauce|hot[- ]pot sauce)\b/i;
const BROTH=/\b(?:broth|stock|soup base)\b/i;
const JAPANESE_POT_NAME='(?:しゃぶしゃぶ|シャブシャブ|すき焼き|すきやき|水炊き|寄せ鍋|ちゃんこ鍋)';
const JAPANESE_BARE_POT='お?鍋(?:料理)?';
const JAPANESE_POT=new RegExp(JAPANESE_POT_NAME+'|(?:^|[\\s。、,!?は])'+JAPANESE_BARE_POT+'(?=$|[\\s。、,!?でのをは])');
const JAPANESE_SAUCE='(?:つけだれ|つけダレ|たれ|タレ|ソース|ポン酢|ごまだれ|ごまダレ)';
const JAPANESE_POT_SAUCE=new RegExp('(?:'+JAPANESE_POT_NAME+'(?:の|用)?|'+JAPANESE_BARE_POT+'(?:の|用))'+JAPANESE_SAUCE,'g');
const JAPANESE_BROTH='(?:スープ|だし汁|出汁|だし|鍋つゆ|つゆ|鍋の汁|(?<![\\p{L}\\p{N}])汁)';
const withoutSauce=(text:string)=>text.replace(new RegExp(SAUCE.source,'gi'),'');
export type PotItem={name:string;portionText?:string|null;portionGrams?:number|null};
export type PotContext={caption:string;names:readonly string[];corrections?:readonly string[];items?:readonly PotItem[]};
// A bottle named "shabu sauce" alone is not evidence of a shared hot pot.
export function sharedPotContext(context:PotContext):boolean {
 if(POT.test(withoutSauce(context.caption))||context.names.some(name=>POT.test(withoutSauce(name))))return true;
 if(JAPANESE_POT.test(context.caption.normalize('NFKC').replace(JAPANESE_POT_SAUCE,'')))return true;
 const namedPotSauce=context.names.some(name=>/\b(?:shabu sauce|hot[- ]pot sauce)\b/i.test(name));
 const items=context.items??context.names.map(name=>({name,portionText:null}));
 return namedPotSauce&&items.some(item=>/\b(?:pork|beef)\b/i.test(item.name)&&!/\b(?:ham|bacon|sausage)\b/i.test(item.name)&&/\b(?:thin(?:ly)?[- ](?:slices?|sliced)|shabu|hot[- ]pot|sukiyaki)\b/i.test(item.name+' '+(item.portionText??'')));
}
export function sharedPotKind(name:string):'broth'|'sauce'|null {
 // The item itself must be the liquid/condiment, not food served with it.
 for(const [kind,term]of [['broth',BROTH],['sauce',SAUCE]]as const){
  const head=new RegExp(term.source+'(?:\\s*\\([^)]*\\))?\\s*[.!]?$','i').exec(name);
  if(head&&!/\b(?:with|in|and|over|on|served)\b/i.test(name.slice(0,head.index)))return kind;
 }
 return null;
}
export function countSharedItem(kind:'broth'|'sauce',context:PotContext):boolean {
 const target=kind==='broth'?'(?:broth|stock|soup base)':'(?:sauce|dipping sauce|shabu sauce|hot[- ]pot sauce)';
 // Amounts are evidence of consumption only beside a completed intake verb.
 // Keep the model's supplied consumed portion; this reader does not convert units.
 const positive='(?:[1-9]\\d*(?:\\.\\d+)?|0?\\.\\d*[1-9]\\d*)';
 const units='(?:kilograms?|kg|grams?|g|millilit(?:er|re)s?|ml|lit(?:er|re)s?|l|ounces?|oz|cups?|bowls?|tablespoons?|tbsp|teaspoons?|tsp)';
 const amount='(?:(?:(?:some|all|any|half)(?:\\s+of)?\\s+)|(?:'+positive+'\\s*'+units+'\\s*(?:of\\s+)?))?(?:the\\s+|this\\s+|my\\s+)?';
 const separator='(?:\\s+|(?=\\d))';
 const directive=new RegExp('\\b(?:(?:i\\s+)?(?:drank|ate|consumed|had|finished|sipped)|count)'+separator+amount+target+'\\b','i');
 const excluded=new RegExp("\\b(?:do not|don't|did not|didn't|have not|haven't|not)\\s+(?:count|drink|eat|consume|have|finish|sip|drank|ate|consumed|had|finished|sipped)"+separator+amount+target+'\\b','i');
 const future=new RegExp('\\b(?:will|would|going to|plan to|want to)\\s+count'+separator+amount+target+'\\b','i');
 const japaneseTarget=kind==='broth'?JAPANESE_BROTH:JAPANESE_SAUCE;
 const japaneseUnits='(?:kg|g|ml|l|キログラム|グラム|ミリリットル|リットル|杯|さじ)';
 const quantity=(group:string)=>'(?<'+group+'>\\d+(?:\\.\\d+)?)\\s*'+japaneseUnits;
 const japaneseItem='(?:'+quantity('before')+'\\s*の\\s*)?'+japaneseTarget+'\\s*(?:[をは]\\s*)?(?:(?:'+quantity('after')+'|少し|少量|全部|半分)\\s*)?(?:[をは]\\s*)?';
 const japaneseDirective=new RegExp(japaneseItem+'(?:飲んだ|飲みました|飲み切った|飲みきった|食べた|食べました|摂取した|摂取しました)(?!ら|り|こと|つもり|わけ|か|[?？])','giu');
 const japaneseExcluded=new RegExp(japaneseItem+'(?:飲まなかった|飲まない|飲んでいない|飲んでいません|飲んでません|飲みません|食べなかった|食べない|食べていない|食べていません|食べてません|食べません|摂取しなかった|摂取しない|摂取していない|摂取していません|摂取してません|摂取しません)','iu');
 let counted=false;
 for(const text of[context.caption,...(context.corrections??[])]){
  const normalized=text.normalize('NFKC');
  const japaneseConsumed=[...normalized.matchAll(japaneseDirective)].some(match=>[match.groups?.before,match.groups?.after].every(value=>value===undefined||Number(value)>0));
  if(excluded.test(normalized)||japaneseExcluded.test(normalized))counted=false;
  else if((!future.test(normalized)&&directive.test(normalized))||japaneseConsumed)counted=true;
 }
 return counted;
}
export function excludeSharedItem(name:string,context:PotContext):boolean {
 const kind=sharedPotKind(name);
 return Boolean(kind&&sharedPotContext(context)&&!countSharedItem(kind,context));
}
export const PINNED_SOURCE=/^(barcode(?:-own)?:|off:|label|user:)/;
const PREFIX='shared-pot:v1:';
export type SharedNutrition={calories?:unknown;protein_g?:unknown;carbs_g?:unknown;fat_g?:unknown;fibre_g?:unknown;sugar_g?:unknown;sodium_mg?:unknown;micronutrients?:unknown;source_ref?:unknown;food_category?:unknown;candidates?:readonly SharedNutrition[]};
export type SharedMarker={kind:'broth'|'sauce';original:SharedNutrition|null};
export function sharedPotMarker(ref:unknown):SharedMarker|null {
 if(typeof ref!=='string'||!ref.startsWith(PREFIX))return null;
 let value:unknown;try{value=JSON.parse(ref.slice(PREFIX.length));}catch{return null;}
 if(!value||typeof value!=='object')return null;
 const v=value as SharedMarker;
 return (v.kind==='broth'||v.kind==='sauce')&&(v.original===null||typeof v.original==='object'&&!Array.isArray(v.original))?v:null;
}
function originalSharedNutrition(row:SharedNutrition|null):SharedNutrition|null {
 if(!row)return null;
 const marked=sharedPotMarker(row.source_ref);
 if(marked)return originalSharedNutrition(marked.original);
 if(Array.isArray(row.candidates)){
  const flattened=row.candidates.flatMap(candidate=>{
   const value=originalSharedNutrition(candidate);
   return value?.candidates?[...value.candidates]:value?[value]:[];
  });
  const unique=[...new Map(flattened.map(value=>[JSON.stringify(value),value])).values()];
  return unique.length===1?unique[0]:unique.length?{source_ref:null,candidates:unique}:null;
 }
 return row;
}
export function sharedNutrition(kind:'broth'|'sauce',original:SharedNutrition|null=null){
 return {calories:0,protein_g:0,carbs_g:0,fat_g:0,fibre_g:0,sugar_g:0,sodium_mg:0,micronutrients:[],resolution:null,record_description:null,record_data_type:null,
  source_ref:PREFIX+JSON.stringify({kind,original:originalSharedNutrition(original)}),food_category:typeof original?.food_category==='string'?original.food_category:null};
}
export const SHABU_SLICE_GRAMS=15;
// Snow Brand BeanStalk Mamecomi, "肉 うす切り1枚": shabu half slice8g,
// whole slice15g (rounded guide). Published estimate, not a measurement of a meal.
export const SHABU_SLICE_SOURCE='https://www.mamecomi.jp/babyfood_recipes/babyfood/ingredients';
export function thinPotMeat(item:PotItem,context:PotContext):'pork'|'beef'|null {
 const meal={...context,items:context.items??[item,...context.names.filter(name=>name!==item.name).map(name=>({name}))]};
 const namedContext=[context.caption,...context.names].some(text=>/\b(?:hot[- ]pot|shabu(?:[- ]shabu)?|sukiyaki)\b/i.test(withoutSauce(text)));
 const sauceContext=context.names.some(name=>/\b(?:shabu sauce|hot[- ]pot sauce)\b/i.test(name));
 if((!namedContext&&!sauceContext)||!sharedPotContext(meal)||/\b(?:ham|bacon|toast|sausage|meatballs?)\b/i.test(item.name))return null;
 if(!/\b(?:thin(?:ly)?[- ](?:sliced?|slices?)|thin slices?|shabu|sukiyaki)\b/i.test(item.name+' '+(item.portionText??'')))return null;
 return /\bpork\b/i.test(item.name)?'pork':/\bbeef\b/i.test(item.name)?'beef':null;
}
export function thinPotPortion(item:PotItem,context:PotContext){
 const meat=thinPotMeat(item,context);
 const count=(item.portionText??item.name).match(/\b(\d+(?:\.\d+)?)\s+(?:thin(?:ly)?[- ](?:cut\s+)?|thinly sliced\s+)?slices?\b/i);
 // Explicit user mass wins; do not misattribute a mass from another caption item.
 const explicitMass=[context.caption,...(context.corrections??[])].some(text=>/\b\d+(?:\.\d+)?\s*(?:g|grams?|kg|kilograms?|oz|ounces?)\b/i.test(text));
 if(!meat)return {grams:item.portionGrams??null,adjusted:false};
 const mass='(\\d+(?:\\.\\d+)?)\\s*(kilograms?|kg|grams?|g|ounces?|oz)\\b';
 const evidence=[...(context.corrections??[])].reverse().map(text=>({text,source:'correction'}));
 evidence.push({text:context.caption,source:'caption'});
 for(const {text,source} of evidence){
  const after=new RegExp('\\b'+meat+'\\b(?:\\s+(?:for\\s+)?(?:shabu|hot[- ]pot|sukiyaki|thin|slices?|weighed|was|is)|,\\s*weighed){0,5}\\s*'+mass,'i').exec(text);
  const before=new RegExp('\\b'+mass+'\\s+(?:(?:of|thin|sliced|shabu)\\s+){0,4}'+meat+'\\b','i').exec(text);
  const stated=after??before;
  if(stated){
   const multiplier=/^(?:kg|kilogram)/i.test(stated[2])?1000:/^(?:oz|ounce)/i.test(stated[2])?28.349523125:1;
   const grams=Number(stated[1])*multiplier;
   if(grams>0&&grams<=100000)return {grams,adjusted:grams!==item.portionGrams,modelGrams:item.portionGrams??null,source};
  }
 }
 if(!count||explicitMass)return {grams:item.portionGrams??null,adjusted:false};
 const slices=Number(count[1]);if(!Number.isFinite(slices)||slices<=0||slices>1000)return{grams:item.portionGrams??null,adjusted:false};
 return{grams:slices*SHABU_SLICE_GRAMS,adjusted:true,modelGrams:item.portionGrams??null,slices,source:SHABU_SLICE_SOURCE};
}
export function thinPotRecordReason(item:PotItem,context:PotContext,description:string):string|null {
 const meat=thinPotMeat(item,context);
 if(meat==='pork'&&/\b(?:pork|pig)\b/i.test(description)&&/\bbelly\b/i.test(description)&&!/\bpork belly\b/i.test(context.caption))
  return 'hot-pot: thin pork requires a lean loin or leg reference; belly was not named by the person';
 if(meat==='beef'&&/\bbeef\b/i.test(description)&&/\b(?:short[- ]plate|plate|belly)\b/i.test(description)&&!/\b(?:beef[- ,]+(?:short[- ]plate|plate|belly)|short[- ]plate(?:[- ,]+beef)?|belly[- ,]+beef)\b/i.test(context.caption))
  return 'hot-pot: thin beef excludes plate/belly unless the person names that cut';
 return null;
}
