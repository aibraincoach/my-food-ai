import {useTranslations} from 'next-intl';
import type {ReactNode} from 'react';
import {font} from '@/lib/theme/font';
import {KeyboardFit} from './KeyboardFit';
import './AuthShell.css';

export function AuthShell({children,legal}:{children:ReactNode;legal?:ReactNode}){
 const t=useTranslations('auth');
 return <main className={`${font.className} mfaAuth-shell`}>
  <KeyboardFit/>
  <section className="mfaAuth-screen" aria-label={t('accountForm')}>{children}</section>
  {legal?<footer className="mfaAuth-legal">{legal}</footer>:null}
 </main>;
}
