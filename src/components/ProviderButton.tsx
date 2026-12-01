"use client";
import {useTranslations} from 'next-intl';


import Image from 'next/image';

type Provider = 'Google' | 'Apple' | 'LINE' | 'ChatGPT' | 'Facebook';
type Props = {provider: Provider; startAction?: () => Promise<void>};
const marks = {
  Google: '/providers/google-g.png', Apple: '/providers/apple-login.png',
  ChatGPT: '/providers/chatgpt-logo-black.svg',
  LINE: '/providers/line-login.png', Facebook: '/providers/facebook-login.png',
};
const colours = {
  Google: {background: '#fff', color: 'var(--color-text)', border: '1px solid var(--color-line)'},
  Apple: {background: '#fff', color: '#1A1917', border: '1px solid var(--color-line)'},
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
    <span data-provider-mark={provider} aria-hidden="true" className="block size-5 shrink-0">
      {provider==='LINE'?<span className="block size-5" style={{backgroundColor:'rgba(30,30,30,.2)',maskImage:`url("${marks.LINE}")`,WebkitMaskImage:`url("${marks.LINE}")`,maskSize:'contain',WebkitMaskSize:'contain',maskRepeat:'no-repeat',WebkitMaskRepeat:'no-repeat',maskPosition:'center',WebkitMaskPosition:'center'}}/>:<Image src={marks[provider]} alt="" width={20} height={20} sizes="20px" className="size-5 object-contain"/>}
    </span>
    <span className="flex-1 text-left whitespace-nowrap">{provider === 'LINE' ? t('lineLogin') : t('providerContinue',{provider})}</span>
      {!startAction && <span className="shrink-0 whitespace-nowrap rounded-full bg-card px-2 py-[3px] text-[11px] font-medium text-muted">{t('comingSoon')}</span>}
  </button>;
  return startAction ? <form action={startAction}>{button}</form> : button;
}
