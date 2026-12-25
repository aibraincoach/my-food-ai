import * as daySummary from '../src/lib/intake/day-summary.ts';
import * as drinkReferences from '../src/lib/intake/drink-references.ts';
import * as nutritionTotals from '../src/lib/nutrition/totals.ts';
import * as cancellationModule from '../src/lib/cancellation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {createTranslator} from 'next-intl';
import * as format from '../src/i18n/format.ts';
import * as intake from '../src/lib/intake/intake.ts';
import * as tea from '../src/lib/intake/tea-references.ts';
import {tokens} from '../src/lib/theme/tokens.ts';

const jsx=(type,props)=>({type,props});
function component(file,locale,dependencies={},states={}) {
 const messages=JSON.parse(fs.readFileSync(new URL('../messages/'+locale+'.json',import.meta.url),'utf8'));
 let cursor=0;
 const modules={
  react:{useEffect(){},useRef:value=>({current:value}),useSyncExternalStore:()=>390,useState:value=>{const index=cursor++;return[index in states?states[index]:typeof value==='function'?value():value,()=>{}]}},
  'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'fragment'},
  'next-intl':{useLocale:()=>locale,useTranslations:namespace=>createTranslator({locale,messages,namespace})},
  '@/i18n/format':format,
  '@/lib/intake/intake':intake,
  '@/lib/intake/day-summary':daySummary,
  '@/lib/posts/day-summary':{daySummaryView:day=>({key:'consumedSummary',params:{count:day.posts?.length??0,pending:day.pending?'yes':'no',unfinished:day.pending??0},notice:null})},
  '@/lib/intake/drink-references':drinkReferences,
  '@/components/ui/Icon':{Icon:'icon'},
  '@/lib/media/photo-retry':{usePhotoRetry:src=>({src,attempt:0,retrying:false,failed:false,key:src,onError(){},onLoad(){}})},
  ...dependencies,
 };
 const source=process.env.MFA_CAFFEINE_SOURCE_ROOT?process.env.MFA_CAFFEINE_SOURCE_ROOT+'/'+file:new URL('../'+file,import.meta.url);
 const exports={};
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(source,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{exports,require:name=>{if(name==='@/lib/cancellation')return cancellationModule;assert.ok(name in modules,name);return modules[name]}});
 return props=>{cursor=0;return exports.default(props)};
}
function textLeaves(node) {
 if(node===null||node===undefined||typeof node==='boolean')return[];
 if(typeof node==='string'||typeof node==='number')return[String(node)];
 if(Array.isArray(node))return node.flatMap(textLeaves);
 return textLeaves(node.props?.children);
}

for(const locale of ['en','ja']) {
 const word=locale==='en'?'caffeine unavailable':'カフェイン量は不明';
 test('real IntakeSheet wires unknown and known caffeine totals in '+locale,()=>{
  const dependencies={
   '@/i18n/display-error':{DisplayError:Error},
   '@/i18n/failure-messages':{useFailureMessages:()=>key=>key},
   '@/lib/posts/capture-failure':{CaptureFailureError:Error,captureFailureText:()=>''},
   '@/components/ui/Sheet':{Sheet:'sheet'},'@/components/ui/Field':{Field:'field'},'@/components/ui/Button':{Button:'button'},
   '@/lib/posts/upload-manager':{uploadManager:{}},'@/lib/intake/tea-references':tea,'@/lib/intake/last-tea':{readLastTea:()=>'tea-black',rememberTea(){}},'@/lib/posts/media-session':{activeMediaUserId:()=>null},
   '@/components/VoiceButton':{default:'voice',useVoiceActivity:()=>({active:false,activeRef:{current:false},onActiveChange(){}})},
  };
  const unknown={kind:'caffeine',source:'item',amount:null,ml:240};
  const known={kind:'caffeine',source:'item',amount:95,ml:120};
  for(const rows of [[unknown],[unknown,known],[known]]) {
   const render=component('src/components/IntakeSheet.tsx',locale,dependencies,{2:rows});
   const leaves=textLeaves(render({embedded:true}));
   const expectedUnknown=rows.some(row=>row.amount===null);
   assert.equal(leaves.some(text=>text.includes(word)),expectedUnknown);
   if(expectedUnknown) {
    const summary=leaves.find(text=>text.includes(word));
    assert.ok(summary.includes(String(rows.reduce((sum,row)=>sum+row.ml,0))));
    assert.doesNotMatch(summary,/\b0 mg\b|\b95 mg\b/);
   }
  }
 });
 test('real StoryPlayer passes the localized unknown caffeine word in '+locale,()=>{
  const dependencies={
   '@/lib/nutrition/totals':nutritionTotals,
   '@/components/LocalTime':{useDeviceTimeZone:()=> 'UTC'},'@/lib/time/local':{formatLocalTime:()=>''},
   'next/link':{default:'link'},'@/lib/theme/tokens':{tokens},
   '@/lib/posts/days':{dateInZone:()=> '2026-11-29',shiftDay:(day,delta)=>new Date(Date.parse(day+'T12:00:00Z')+delta*86400000).toISOString().slice(0,10)},
   '@/components/ResultsCard':{ResultsCard:'card'},
   '@/components/MedEntries':{default:'med-entries'},
  };
  const render=component('src/components/StoryPlayer.tsx',locale,dependencies);
  const day={date:'2026-11-29',posts:[],pending:0,totals:{calories:0,protein_g:0,carbs_g:0,fat_g:0},intake:{water:0,caffeine:95,caffeineUnknown:true}};
  const leaves=textLeaves(render({day,zone:'UTC',onClose(){},onDay(){},cell(){}}));
  assert.ok(leaves.includes(word));
  assert.equal(leaves.some(text=>/\b0 mg\b|\b95 mg\b/.test(text)),false);
 });
}

for(const locale of ['en','ja'])test('actual IntakeSheet day line renders known-zero alcohol and keeps invalid amounts unknown: '+locale,()=>{
 const dependencies={
  '@/i18n/display-error':{DisplayError:Error},'@/i18n/failure-messages':{useFailureMessages:()=>key=>key},
  '@/lib/posts/capture-failure':{CaptureFailureError:Error,captureFailureText:()=>''},
  '@/components/ui/Sheet':{Sheet:'sheet'},'@/components/ui/Field':{Field:'field'},'@/components/ui/Button':{Button:'button'},
  '@/lib/posts/upload-manager':{uploadManager:{}},'@/lib/intake/tea-references':tea,'@/lib/intake/last-tea':{readLastTea:()=>'tea-black',rememberTea(){}},'@/lib/posts/media-session':{activeMediaUserId:()=>null},
  '@/components/VoiceButton':{default:'voice',useVoiceActivity:()=>({active:false,activeRef:{current:false},onActiveChange(){}})},
 };
 for(const amount of [14,0,null,NaN]){
  const known=amount!==null&&Number.isFinite(amount),rows=[{kind:'alcohol',amount,alcoholG:amount,ml:150,caffeineMg:0}];
  const render=component('src/components/IntakeSheet.tsx',locale,dependencies,{2:rows});
  const line=textLeaves(render({embedded:true})).find(text=>text.startsWith(locale==='en'?'Today:':'今日：'));
  assert.equal(line,locale==='en'?'Today: 0 ml · 0 mg caffeine'+(known?` · ${amount} g alcohol`:' · alcohol unavailable'):'今日：0 ml · カフェイン 0 mg'+(known?` · アルコール ${amount} g`:' · アルコール量は不明'));
 }
});
