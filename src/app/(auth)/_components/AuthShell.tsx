import {useTranslations} from 'next-intl';
import type {ReactNode} from 'react';
import {font} from '@/lib/theme/font';
import {AuthProduct} from './AuthProduct';
import './AuthShell.css';

export function AuthShell({children,emailFirst=false}:{children:ReactNode;emailFirst?:boolean}){
 const t=useTranslations('auth');
  return <main className={`${font.className} mfaAuth-shell ${emailFirst?'mfaAuth-emailFirst':''}`}>
    {!emailFirst&&<section className="mfaAuth-product" aria-label={t('sampleLabel')}><AuthProduct/></section>}
    <section className="mfaAuth-formPane" aria-label={t('accountForm')}><div className="mfaAuth-form">{children}</div></section>
  </main>;
}
