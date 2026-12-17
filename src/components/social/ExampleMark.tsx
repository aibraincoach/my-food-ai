'use client';
import {useTranslations} from 'next-intl';
// Round 49: the one mark for anything from an official example account. A
// neutral label, never a warning. #1839: the mark takes what it marks, so a
// screen reader calls a meal an "Example meal" and an account an "Example account".
export default function ExampleMark({size='card',subject}:{size?:'card'|'account';subject:'meal'|'account'}){
 const t=useTranslations('social');
 // The spoken label is the mark's accessible name (role="note"), so the
 // accessibility tree exposes exactly "Example account" / "Example meal".
 return <span data-example-mark role="note" aria-label={t(subject==='account'?'exampleAccountLabel':'exampleMarkLabel')} className={`inline-flex h-[22px] flex-none items-center rounded-[11px] bg-card px-[9px] font-semibold text-text ring-1 ring-inset ring-line ${size==='account'?'text-[13px]':'text-[12px]'}`}>
  <span aria-hidden="true">{t('exampleMark')}</span>
 </span>;
}
