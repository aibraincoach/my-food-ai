import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {NextIntlClientProvider,useTranslations} from 'next-intl';
import en from '../../messages/en.json';
import ja from '../../messages/ja.json';
import {ResultsCard} from '../../src/components/ResultsCard';
import {cardDataFromRow} from '../../src/lib/pipeline/card-data';
import ItemRows from '../../src/components/ItemRows';
import ItemEditSheet from '../../src/components/ItemEditSheet';
import WineDetails from '../../src/components/WineDetails';
import type {DetailItem} from '../../src/lib/posts/items';
import {FOOD_MATCH_VERSION} from '../../src/lib/fdc/version';
const facts={portion_grams:null,portion_text:'150 ml',calories:null,protein_g:null,carbs_g:null,fat_g:null,fibre_g:null,sugar_g:null,sodium_mg:null,micronutrients:[],box:null,mask_path:null,maskUrl:null,source:'model' as const,resolution:null};
const items:DetailItem[]=[
 {...facts,id:'cocktail',name:'謎:  ABC cocktail (unknown cocktail)',source_ref:'unavailable:unknown_cocktail:謎:  ABC cocktail'},
 {...facts,id:'wine',name:'Wine (label unreadable)',source_ref:'unavailable:wine_label_unreadable:'},
 {...facts,id:'typed',name:'Wine (label unreadable)',source_ref:'unavailable:no_match:Ordinary food'},
 {...facts,id:'printed',name:'Domaine Réserve 2021',source_ref:'173190'},
 {...facts,id:'matched',name:'Wine (label unreadable)',calories:100,source_ref:'173190',resolution:{source:'selected',name:'Wine (label unreadable)',reference:'173190',matcherVersion:FOOD_MATCH_VERSION,displayName:{key:'wineLabelUnreadable'},wine:{styleKey:null,printedStyle:null,printedColour:'red',printedAbv:null,abvSource:'unknown',labelReadable:false}}},
];
function CardPreview({locale}:{locale:'en'|'ja'}){
 const t=useTranslations('card'),tn=useTranslations('nutrition');
 const data=cardDataFromRow({items:items.slice(0,2)},locale,{t,tn});
 return <ResultsCard locale={locale} t={t} tn={tn} data={data}/>;
}
function Fixture(){
 const [selected,select]=useState<DetailItem|null>(null);
 const locale=new URLSearchParams(location.search).get('lang')==='en'?'en':'ja';
 return <NextIntlClientProvider locale={locale} messages={locale==='en'?en:ja} timeZone="UTC">
  <main className="bg-surface text-text" style={{width:390,minHeight:844,paddingTop:24}}>
   <ItemRows items={items} onSelect={select} onAdd={()=>{}}/>
   <WineDetails items={items}/>
   <CardPreview locale={locale}/>
   {selected&&<ItemEditSheet key={selected.id} postId="fixture" item={selected} color="#64748b" onClose={()=>select(null)} onSaved={()=>select(null)} onAdd={()=>{}}/>}
  </main>
 </NextIntlClientProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
