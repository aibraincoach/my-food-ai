'use client';
import {useTranslations} from 'next-intl';
// Round 49: the one mark for anything from an official example account. A
// neutral label, never a warning; read aloud as "Example meal".
export default function ExampleMark({size='card'}:{size?:'card'|'account'}){
 const t=useTranslations('social');
 return <span data-example-mark className={`inline-flex h-[22px] flex-none items-center rounded-[11px] bg-card px-[9px] font-semibold text-text ring-1 ring-inset ring-line ${size==='account'?'text-[13px]':'text-[12px]'}`}>
  <span aria-hidden="true">{t('exampleMark')}</span><span className="sr-only">{t('exampleMarkLabel')}</span>
 </span>;
}
