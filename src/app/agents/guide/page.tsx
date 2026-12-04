import {getLocale,getTranslations} from 'next-intl/server';
import {agentGuideParts} from '@/lib/agents/guide';
import GuideContent from './GuideContent';
export default async function AgentGuide(){
 const [locale,t]=await Promise.all([getLocale(),getTranslations('agents')]);
 const parts=await agentGuideParts(locale==='ja'?'ja':'en');
 return <main className="mx-auto flex w-full max-w-[800px] flex-col gap-4 px-screen-x py-8 text-[15px] leading-[1.6] text-text">
  <a href="/agents/guide.md" className="flex min-h-tap items-center underline underline-offset-2">{t('guideMarkdown')}</a>
  <GuideContent parts={parts}/>
 </main>;
}
