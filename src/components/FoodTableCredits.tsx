import {useTranslations} from 'next-intl';
import {CREDIT_KEYS,type TableSource} from '@/lib/foods/refs';
const OGL='https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
const LINKS:Record<TableSource,Record<string,string>>={
 mext:{table:'https://www.mext.go.jp/a_menu/syokuhinseibun/mext_00001.html'},
 uk:{table:'https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid',license:OGL},
 canada:{table:'https://food-nutrition.canada.ca/cnf-fce/?lang=eng',license:'https://open.canada.ca/en/open-government-licence-canada'},
};
/** Each table's licence asks for its credit wherever its numbers are shown. */
export default function FoodTableCredits({sources}:{sources:readonly TableSource[]}){
 const t=useTranslations('card');
 return sources.map(source=>{
  const link=(name:string)=>function CreditLink(chunks:React.ReactNode){return <a href={LINKS[source][name]} target="_blank" rel="noopener noreferrer" className="underline">{chunks}</a>;};
  return <p key={source} className="text-meta text-muted">{t.rich(CREDIT_KEYS[source],{table:link('table'),license:link('license')})}</p>;
 });
}
