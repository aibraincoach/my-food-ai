import type {SourceContext} from './match';

/** Hidden retrieval input. This is never a display name or a translation fallback. */
export function readJapaneseName(value:unknown):string|null {
 if(typeof value!=="string")return null;
 const name=value.trim();
 // Unicode mode matches only unpaired surrogate units, never a valid pair.
 // PostgreSQL JSONB cannot represent those malformed optional strings.
 return name.length>0&&name.length<=160&&!name.includes('\0')&&!/[\uD800-\uDFFF]/u.test(name)&&/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name)?name:null;
}
export function foodSourceContext(authorLocale:unknown,nameJa:unknown):SourceContext {
 const displayName=authorLocale==='ja'?readJapaneseName(nameJa):null;
 return displayName?{kind:'localized',locale:'ja',displayName}:{kind:'usda-only'};
}
export const japaneseRetrievalInstruction='\nFor each food, also return name_ja: a Japanese food name grounded in this same analysis, for reference retrieval only, or null if uncertain. Keep name in English exactly as before. Never replace the English name with name_ja.';
export function withJapaneseNames<T extends object>(schema:T,authorLocale:unknown):T {
 if(authorLocale!=='ja')return schema;
 const typed=schema as T & {properties:{items:{items:{properties:object;required:string[]}}}};
 const items=typed.properties.items.items;
 return {...schema,properties:{...typed.properties,items:{...typed.properties.items,items:{...items,required:[...items.required,'name_ja'],properties:{...items.properties,name_ja:{type:['string','null']}}}}}};
}
