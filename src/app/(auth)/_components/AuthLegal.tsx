import {getLocale,getTranslations} from 'next-intl/server';
import Link from 'next/link';
import {HCaptchaNotice} from '@/components/HCaptcha';
import {legalLabels,legalLocale} from '@/lib/legal/content';

/** The agreement for people who join, the two documents, and the bot check's own notice. */
export async function AuthLegal(){
 const [t,language]=await Promise.all([getTranslations('auth'),getLocale().then(legalLocale)]),labels=legalLabels[language];
 return <>
  <p data-joining-agreement>{t('joiningAgreement')}</p>
  <nav aria-label={labels.navigation} className="flex gap-5">
   <Link href={`/privacy?lang=${language}`} className="mfaAuth-link">{labels.privacy}</Link>
   <Link href={`/terms?lang=${language}`} className="mfaAuth-link">{labels.terms}</Link>
  </nav>
  <HCaptchaNotice/>
 </>;
}
