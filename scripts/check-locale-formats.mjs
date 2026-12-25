import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

// These are contracts, not viewer presentation. Each exemption also checks the
// syntax of the use; adding a rendered formatter in these files still fails.
const timezoneReaders=new Set([
 'src/lib/time/local.ts','src/lib/posts/upload-manager.ts','src/lib/posts/feed.ts',
 'src/components/useDrinkCard.ts','src/components/SearchBox.tsx','src/components/SavedMealsSheet.tsx',
 'src/components/LogAgainSheet.tsx','src/components/LocalTimeZone.tsx','src/components/LocalTime.tsx',
 'src/components/IntakeSheet.tsx','src/components/Feed.tsx','src/components/DeletePostSheet.tsx',
 'src/components/DayRings.tsx','src/components/ComposerDrinks.tsx','src/lib/time/zone-rules.ts',
]);
const englishWriters=new Map([
 ['src/lib/posts/worker-comments.ts','Model context uses an explicit English protocol; human readers format separately.'],
 ['src/lib/worker/jobs/remainder.ts','Model wording checks use an explicit English protocol before structured persistence.'],
 ['src/lib/worker/jobs/recompute.ts','Model wording checks use an explicit English protocol before structured persistence.'],
 ['src/lib/agents/ops.ts','Agent operation replies are stored English contracts until #1219.'],
 ['src/lib/pipeline/wording.ts','Persisted pipeline wording is English, independent of the viewer.'],
]);
const cardWriters=new Set(['src/lib/pipeline/results-card.tsx','src/lib/pipeline/render-zone.ts','src/lib/pipeline/read-card-data.ts','src/lib/posts/items.ts']);
const machineDates=new Set(['src/lib/time/zone-rules.ts','src/lib/posts/days.ts','src/lib/search/dates.ts','src/lib/posts/capture-zone.ts']);
function unwrap(node){while(node&&(ts.isAsExpression(node)||ts.isTypeAssertionExpression(node)||ts.isParenthesizedExpression(node)||ts.isSatisfiesExpression(node)))node=node.expression;return node;}
function fixed(node){node=unwrap(node);return node&&ts.isStringLiteralLike(node)&&/^en(?:-(?:US|GB))?$/.test(node.text);}
function missing(node){node=unwrap(node);return !node||ts.isIdentifier(node)&&node.text==='undefined'||ts.isVoidExpression(node);}
function name(node){return node&&(ts.isIdentifier(node)||ts.isStringLiteralLike(node))?node.text:undefined;}
function intl(node){const e=unwrap(node.expression);return e&&ts.isPropertyAccessExpression(e)&&ts.isIdentifier(e.expression)&&e.expression.text==='Intl'&&['NumberFormat','DateTimeFormat','ListFormat'].includes(e.name.text)?e.name.text:null;}
function zoneOnly(node){
 const options=node.parent;
 return ts.isPropertyAccessExpression(options)&&options.name.text==='resolvedOptions'&&ts.isCallExpression(options.parent)&&ts.isPropertyAccessExpression(options.parent.parent)&&options.parent.parent.name.text==='timeZone';
}
function dateParts(node){return ts.isPropertyAccessExpression(node.parent)&&node.parent.name.text==='formatToParts';}
function zoneValidation(node){
 const options=unwrap(node.arguments?.[1]);
 return !!options&&ts.isObjectLiteralExpression(options)&&options.properties.length===1&&name(options.properties[0].name)==='timeZone'&&(ts.isExpressionStatement(node.parent)||zoneOnly(node));
}

export function inspectLocaleFormats(source, file) {
 file=file.replaceAll('\\','/');
 const tree=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
 const failures=[],allowed=[],seen=new Set(),covered=[];
 const record=(node,reason,allow=false)=>{
  const key=node.getStart(tree);if(seen.has(key))return;seen.add(key);covered.push([key,node.end]);
  (allow?allowed:failures).push({file,line:tree.getLineAndCharacterOfPosition(key).line+1,reason,source:node.getText(tree)});
 };
 const explicit=(node,kind)=>{
  if(file==='src/app/admin/console-presentation.tsx'&&kind==='format')return 'Round27 screenshot59 header explicitly specifies English-only admin console, including rendered dates.';
  if(file==='src/i18n/format.ts')return 'Central locale formatting boundary; callers supply the active locale.';
  if(kind==='binding'&&englishWriters.has(file))return englishWriters.get(file);
  if(kind==='property'&&file==='src/i18n/machine-messages.ts')return 'API machine-message contract is English; viewer failures use localized keys.';
  if(cardWriters.has(file)&&['translator','card-data','jsx'].includes(kind))return 'Stored English card/PNG contract; live cards use the reader locale (#1219/#1220).';
  return null;
 };
 const checkFixed=(node,kind)=>{if(!fixed(node))return;const reason=explicit(node,kind);record(node,reason??'Fixed English locale outside an explicit machine contract',!!reason);};
 function visit(node){
  if(ts.isCallExpression(node)||ts.isNewExpression(node)){
   const type=intl(node),args=node.arguments??[];
   if(type&&(missing(args[0])||fixed(args[0]))){
    const machine=type==='DateTimeFormat'&&machineDates.has(file)&&fixed(args[0])&&(dateParts(node)||zoneValidation(node));
    const timezone=type==='DateTimeFormat'&&timezoneReaders.has(file)&&missing(args[0])&&zoneOnly(node);
    const boundary=explicit(node,'format');
    const reason=machine?'Machine calendar parts or timezone validation; no rendered date text.':timezone?'Device timezone identifier only; no locale-formatted text is rendered.':boundary;
    record(args[0]??node,reason??'An active locale argument is required',!!reason);
   }
   const e=unwrap(node.expression);
   if(ts.isPropertyAccessExpression(e)&&/^toLocale(?:Date|Time)?String$/.test(e.name.text)){
    if(missing(args[0]))record(args[0]??node,'An active locale argument is required');
    else checkFixed(args[0],'format');
   }
   if(ts.isIdentifier(e)){
    if(/^(?:card|nutrition|nutrients)Translator$/.test(e.text))checkFixed(args[0],'translator');
    if(e.text==='cardDataFromRow')checkFixed(args[1],'card-data');
    if(/^format(?:Number|Date|Energy|Nutrient|Portion|MicroNutrient)$/.test(e.text))checkFixed(args[0],'format');
   }
  }
  if((ts.isVariableDeclaration(node)||ts.isParameter(node)||ts.isBindingElement(node))&&(name(node.name)==='locale'||ts.isBindingElement(node)&&name(node.propertyName)==='locale'))checkFixed(node.initializer,'binding');
  if(ts.isPropertyAssignment(node)&&name(node.name)==='locale')checkFixed(node.initializer,'property');
  if(ts.isJsxAttribute(node)&&name(node.name)==='locale'&&node.initializer)checkFixed(ts.isJsxExpression(node.initializer)?node.initializer.expression:node.initializer,'jsx');
  // Historical en-US ban also covers aliases/arrays outside known boundaries.
  if(ts.isStringLiteralLike(node)&&node.text==='en-US'){
   if(!covered.some(([start,end])=>start<=node.getStart(tree)&&node.end<=end))checkFixed(node,'format');
  }
  ts.forEachChild(node,visit);
 }
 visit(tree);return {failures,allowed};
}
export function checkLocaleFormats(root=process.cwd()){
 const failures=[],allowed=[];
 function walk(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
  const file=path.join(dir,entry.name);if(entry.isDirectory())walk(file);
  else if(/\.[cm]?[jt]sx?$/.test(entry.name)){const result=inspectLocaleFormats(fs.readFileSync(file,'utf8'),path.relative(root,file));failures.push(...result.failures);allowed.push(...result.allowed);}
 }}
 walk(path.join(root,'src'));return {failures,allowed};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=checkLocaleFormats();console.log(JSON.stringify(result,null,2));if(result.failures.length)process.exitCode=1;
}
