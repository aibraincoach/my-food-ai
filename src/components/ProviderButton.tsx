"use client";
import {useTranslations} from 'next-intl';


import Image from 'next/image';

type Provider = 'Google' | 'Apple' | 'LINE' | 'ChatGPT' | 'Facebook';
type Props = {provider: Provider; startAction?: () => Promise<void>};
const marks = {
  Google: '/providers/google-sign-in.png', Apple: '/providers/apple-login.png',
  ChatGPT: '/providers/chatgpt-logo-black.svg',
  LINE: '/providers/line-login.png', Facebook: '/providers/facebook-login.png',
};
const colours = {
  Google: {background: '#fff', color: 'var(--color-text)', border: '1px solid var(--color-line)'},
  Apple: {background: '#fff', color: '#1A1917', border: '1px solid #000'},
  LINE: {background: '#fff', color: 'rgba(30,30,30,.2)', border: '1px solid rgba(229,229,229,.6)'},
  Facebook: {background: '#fff', color: 'var(--color-text)', border: '1px solid var(--color-line)'},
  ChatGPT: {background: '#fff', color: 'var(--color-text)', border: '1px solid var(--color-line)'},
};

export default function ProviderButton({provider, startAction}: Props) {
 const t=useTranslations('auth');
  const button = <button type={startAction ? 'submit' : 'button'}
    disabled={!startAction}
    style={{...colours[provider], height: startAction ? 44 : 36}}
    className="flex w-full items-center gap-[10px] rounded-field px-3 text-comment font-semibold">
    <Image src={marks[provider]} alt="" width={provider==='Google'?32:20} height={provider==='Google'?32:20} sizes={provider==='Google'?'32px':'20px'} className={provider==='LINE'?'shrink-0 rounded-[4px] bg-[#06C755]':'shrink-0'}/>
    <span className="flex-1 text-left whitespace-nowrap">{provider === 'LINE' ? t('lineLogin') : t('providerContinue',{provider})}</span>
      {!startAction && <span className="shrink-0 whitespace-nowrap rounded-full bg-card px-2 py-[3px] text-[11px] font-medium text-muted">{t('comingSoon')}</span>}
  </button>;
  return startAction ? <form action={startAction}>{button}</form> : button;
}
