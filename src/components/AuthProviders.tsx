import {getTranslations} from 'next-intl/server';
import {headers} from 'next/headers';
import ProviderButton from '@/components/ProviderButton';
import {appleBrowserEligible} from '@/lib/auth/apple-browser';

export default async function AuthProviders() {
  const t=await getTranslations('auth');
  const apple = appleBrowserEligible((await headers()).get('user-agent') ?? '');
  // Setup is pending. Each provider's own PR makes its one action live.
  return <section className="mfaAuth-providers flex flex-col gap-[6px]" aria-label={t('providersSoon')}>
    <p className="mfaAuth-providerDivider text-center text-meta text-muted">{t('providersSoon')}</p>
    {apple && <ProviderButton provider="Apple" />}
    <ProviderButton provider="Google" />
    <ProviderButton provider="LINE" />
    <ProviderButton provider="Facebook" />
    <ProviderButton provider="ChatGPT" />
  </section>;
}
